import { Pool, type PoolClient, type PoolConfig } from "pg";
import type { RuntimeRolePoolGate } from "./runtime-role-gate";

/**
 * The two errors `pg-pool` raises when `connectionTimeoutMillis` runs out before a request gets a
 * connection: waiting for a busy pool, and opening a new connection. Neither sent a query.
 * `app-pool.test.ts` produces both with the installed `pg`, so a renamed message fails there.
 */
const CONNECTION_TIMEOUT_MESSAGES: ReadonlySet<string> = new Set([
  "timeout exceeded when trying to connect",
  "Connection terminated due to connection timeout",
]);

/** True for an error of `pg-pool`'s connection timeout: no statement reached PostgreSQL. */
export function isConnectionTimeoutError(error: unknown): boolean {
  return error instanceof Error && CONNECTION_TIMEOUT_MESSAGES.has(error.message);
}

/** The callback form of `Pool.connect`, the one `pool.query` uses. */
type ConnectCallback = Parameters<Pool["connect"]>[0];

/**
 * A pool whose connection timeout survives an event-loop stall (ticket 10/01). `pg-pool` measures
 * the timeout with a timer; when the loop is blocked for longer (a `next dev` compile, a large PDF
 * render, a GC pause), Node runs the expired timer before the socket I/O that would have handed
 * over the connection, so every request waiting at that moment fails although PostgreSQL is idle.
 * A connection that timed out is asked for once more: nothing was sent, so the retry is safe, and
 * after a stall it is served at once. A pool that stays exhausted still fails, after two timeouts.
 */
export interface AppPoolOptions {
  /**
   * Optional fail-closed gate enforced on every checkout until the runtime role is verified
   * (reliability ticket 08).
   */
  readonly runtimeRoleGate?: RuntimeRolePoolGate;
}

class StallTolerantPool extends Pool {
  private readonly runtimeRoleGate: RuntimeRolePoolGate | undefined;

  constructor(config: PoolConfig, options: AppPoolOptions = {}) {
    super(config);
    this.runtimeRoleGate = options.runtimeRoleGate;
  }

  override connect(): Promise<PoolClient>;
  override connect(callback: ConnectCallback): void;
  override connect(callback?: ConnectCallback): Promise<PoolClient> | undefined {
    const acquired = this.connectWithOneRetry();
    if (callback === undefined) {
      return acquired;
    }
    acquired.then(
      (client) => {
        callback(undefined, client, (release?: unknown) => {
          client.release(release instanceof Error || release === true ? release : undefined);
        });
      },
      (error: unknown) => {
        callback(
          error instanceof Error ? error : new Error("PostgreSQL connection failed"),
          undefined,
          () => undefined,
        );
      },
    );
    return undefined;
  }

  private async connectWithOneRetry(): Promise<PoolClient> {
    this.runtimeRoleGate?.assertNotRejected();
    let client: PoolClient;
    try {
      client = await super.connect();
    } catch (error: unknown) {
      if (!isConnectionTimeoutError(error) || this.ending) {
        throw error;
      }
      client = await super.connect();
    }
    if (this.runtimeRoleGate !== undefined) {
      try {
        await this.runtimeRoleGate.verifyClient(client);
      } catch (error: unknown) {
        client.release(true);
        throw error;
      }
    }
    return client;
  }
}

/** The application's PostgreSQL pool: a `pg` pool whose connection timeout survives stalls. */
export function createAppPool(config: PoolConfig, options?: AppPoolOptions): Pool {
  return new StallTolerantPool(config, options);
}
