import { sql } from "drizzle-orm";
import { Client } from "pg";
import { z } from "zod";
import { ENCOUNTER_STATUSES } from "@/db/schema/enums";
import type { DbOrTx } from "@/lib/audit/audit-service";
import { getServerEnv } from "@/lib/env";
import { logger } from "@/lib/logger";

export const CLINIC_QUEUE_CHANNEL = "clinic_queue_events";

export const QUEUE_EVENT_TYPES = [
  "ENCOUNTER_CREATED",
  "ENCOUNTER_UPDATED",
  "ENCOUNTER_REASSIGNED",
] as const;

export type QueueEventType = (typeof QUEUE_EVENT_TYPES)[number];

/**
 * Strictly PII/PHI-free queue notification payload broadcast via PostgreSQL
 * `NOTIFY clinic_queue_events` and forwarded over SSE.
 * Clients use these IDs to refetch or hydrate their authorized queue view.
 */
export const queueEventPayloadSchema = z.object({
  type: z.enum(QUEUE_EVENT_TYPES),
  encounterId: z.string().uuid(),
  professionalId: z.string().uuid(),
  previousProfessionalId: z.string().uuid().optional(),
  roomId: z.string().uuid(),
  status: z.enum(ENCOUNTER_STATUSES),
  version: z.number().int().positive(),
  timestamp: z.string().datetime(),
});

export type QueueEventPayload = z.infer<typeof queueEventPayloadSchema>;

export type QueueEventSubscriber = (event: QueueEventPayload) => void;

export const SSE_HEARTBEAT_INTERVAL_MS = 25_000;
export const SSE_HEARTBEAT_COMMENT = ": ping\n\n";

const RECONNECT_DELAY_MS = 3_000;

/**
 * Formats a queue event as an SSE frame.
 */
export function formatSseEvent(event: QueueEventPayload, eventId?: string): string {
  const idLine = eventId !== undefined ? `id: ${eventId}\n` : "";
  return `${idLine}event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

/**
 * Emits a PostgreSQL `NOTIFY clinic_queue_events` event containing only
 * non-PII technical identifiers. When invoked inside a transaction, PostgreSQL
 * delivers the notification atomically upon COMMIT (and drops it on ROLLBACK).
 */
export async function emitQueueNotification(
  dbOrTx: DbOrTx,
  event: QueueEventPayload,
): Promise<void> {
  const validated = queueEventPayloadSchema.parse(event);
  const payload = JSON.stringify(validated);

  await dbOrTx.execute(sql`SELECT pg_notify(${CLINIC_QUEUE_CHANNEL}, ${payload})`);
}

/**
 * Lightweight PostgreSQL `LISTEN clinic_queue_events` + in-process SSE hub.
 * Maintains a single dedicated `pg.Client` connection while at least one
 * subscriber is attached, and safely survives Next.js dev HMR via `globalThis`.
 */
export class QueueSseHub {
  private readonly subscribers = new Set<QueueEventSubscriber>();
  private readonly interruptHandlers = new Set<() => void>();
  private listenClient: Client | null = null;
  private connectPromise: Promise<void> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private isClosing = false;

  public get subscriberCount(): number {
    return this.subscribers.size;
  }

  public subscribe(listener: QueueEventSubscriber, onInterrupted?: () => void): () => void {
    this.isClosing = false;
    this.subscribers.add(listener);
    if (onInterrupted !== undefined) {
      this.interruptHandlers.add(onInterrupted);
    }
    void this.ensureListening();

    let unsubscribed = false;
    return () => {
      if (unsubscribed) {
        return;
      }
      unsubscribed = true;
      this.subscribers.delete(listener);
      if (onInterrupted !== undefined) {
        this.interruptHandlers.delete(onInterrupted);
      }
    };
  }

  /**
   * Dispatches a validated event to all active in-process subscribers.
   */
  public broadcast(event: QueueEventPayload): void {
    const parsed = queueEventPayloadSchema.safeParse(event);
    if (!parsed.success) {
      logger.warn("Ignored invalid queue event payload in SSE hub", {
        issueCount: parsed.error.issues.length,
      });
      return;
    }

    for (const subscriber of this.subscribers) {
      try {
        subscriber(parsed.data);
      } catch (error: unknown) {
        logger.error("Queue SSE subscriber callback failed", {
          encounterId: parsed.data.encounterId,
          errorName: error instanceof Error ? error.name : "UnknownError",
        });
      }
    }
  }

  public async ensureListening(): Promise<void> {
    if (this.isClosing || this.listenClient !== null) {
      return;
    }
    if (this.connectPromise !== null) {
      return this.connectPromise;
    }

    this.connectPromise = this.connectAndListen().finally(() => {
      this.connectPromise = null;
    });

    return this.connectPromise;
  }

  public async close(): Promise<void> {
    this.isClosing = true;
    this.subscribers.clear();
    this.interruptHandlers.clear();

    if (this.reconnectTimer !== null) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    const client = this.listenClient;
    this.listenClient = null;
    if (client !== null) {
      try {
        await client.end();
      } catch (error: unknown) {
        logger.warn("Error closing PostgreSQL LISTEN client", {
          errorName: error instanceof Error ? error.name : "UnknownError",
        });
      }
    }
  }

  private async connectAndListen(): Promise<void> {
    const env = getServerEnv();
    const client = new Client({
      connectionString: env.DATABASE_URL,
      keepAlive: true,
      connectionTimeoutMillis: 5_000,
    });

    client.on("notification", (msg) => {
      if (msg.channel !== CLINIC_QUEUE_CHANNEL || msg.payload === undefined) {
        return;
      }
      this.handleRawNotification(msg.payload);
    });

    client.on("error", (error: Error) => {
      logger.error("PostgreSQL LISTEN client error", {
        channel: CLINIC_QUEUE_CHANNEL,
        errorName: error.name,
      });
      this.handleDisconnect(client);
    });

    client.on("end", () => {
      this.handleDisconnect(client);
    });

    try {
      await client.connect();
      await client.query(`LISTEN ${CLINIC_QUEUE_CHANNEL}`);
      if (this.isClosing) {
        await client.end();
        return;
      }
      this.listenClient = client;
      logger.info("Queue SSE hub listening on PostgreSQL channel", {
        channel: CLINIC_QUEUE_CHANNEL,
      });
    } catch (error: unknown) {
      logger.error("Failed to connect PostgreSQL LISTEN client", {
        channel: CLINIC_QUEUE_CHANNEL,
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
      try {
        await client.end();
      } catch {
        // Ignore secondary close error
      }
      this.scheduleReconnect();
    }
  }

  private handleRawNotification(rawPayload: string): void {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawPayload);
    } catch {
      logger.warn("Received non-JSON payload on queue notification channel", {
        channel: CLINIC_QUEUE_CHANNEL,
      });
      return;
    }

    const parsed = queueEventPayloadSchema.safeParse(parsedJson);
    if (!parsed.success) {
      logger.warn("Received malformed queue event payload from PostgreSQL", {
        channel: CLINIC_QUEUE_CHANNEL,
        issueCount: parsed.error.issues.length,
      });
      return;
    }

    this.broadcast(parsed.data);
  }

  private handleDisconnect(client: Client): void {
    if (this.listenClient === client) {
      this.listenClient = null;
      // Notifications sent while disconnected are lost: end the browser streams so
      // every client reconnects and refetches its queue.
      for (const interrupt of [...this.interruptHandlers]) {
        interrupt();
      }
    }
    if (!this.isClosing && this.subscribers.size > 0) {
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.isClosing || this.reconnectTimer !== null || this.subscribers.size === 0) {
      return;
    }

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.isClosing && this.subscribers.size > 0) {
        void this.ensureListening();
      }
    }, RECONNECT_DELAY_MS);
  }
}

declare global {
  var __clinicaChangQueueSseHub: QueueSseHub | undefined;
}

/**
 * Returns the process-wide QueueSseHub singleton (safe across Next.js dev HMR).
 */
export function getQueueSseHub(): QueueSseHub {
  if (globalThis.__clinicaChangQueueSseHub === undefined) {
    globalThis.__clinicaChangQueueSseHub = new QueueSseHub();
  }
  return globalThis.__clinicaChangQueueSseHub;
}
