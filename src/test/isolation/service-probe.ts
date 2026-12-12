import type { TenantScope } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import type { LocalFilesystemAttachmentStorage } from "@/lib/attachments/attachment-service";
import type { RequestClientMetadata } from "@/lib/auth/session";
import type { ImmutableObjectStore } from "@/lib/storage/object-store";
import type { TestDatabases } from "../test-clinic";
import type { ClinicGraphActors, ClinicGraphIds } from "./clinic-graph";

/**
 * Service probes of spec 02 (ticket 10): every exported operation of a clinic service runs as an
 * actor of clinic B against the ids of clinic A. Each probe is written once against `target`;
 * the suite runs it with clinic A's ids and with phantom ids that exist nowhere, and compares.
 */

export const PROBE_CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-isolation-probe",
};

/** What a probe sees: the acting clinic, its own rows, and the ids it aims at. */
export interface ProbeWorld {
  readonly scope: TenantScope;
  readonly actors: ClinicGraphActors;
  /** The acting clinic's own rows, for references that must be valid (its room, its patient...). */
  readonly own: ClinicGraphIds;
  /** The ids the probe attacks: clinic A's rows, or phantom ids that exist in no clinic. */
  readonly target: ClinicGraphIds;
  /** Text written into the target's names and notes: a search term aimed at the target. */
  readonly targetTag: string;
  /** Today in the clinic timezone (`YYYY-MM-DD`), the day the graphs were written. */
  readonly today: string;
  readonly documentStore: ImmutableObjectStore;
  readonly attachmentStorage: LocalFilesystemAttachmentStorage;
  /** The app role's handle without a clinic, for the dependencies of identity services (MFA). */
  readonly platformDb: TestDatabases["app"];
}

/** Any exported service function; the coverage test matches probes to exports by identity. */
export type ServiceOperation = (...args: never[]) => unknown;

interface ProbeBase {
  /** The exported function under probe (one probe at least per export). */
  readonly operation: ServiceOperation;
  /** What the probe does, in a few words, for the test title. */
  readonly scenario: string;
  run(world: ProbeWorld): Promise<unknown>;
}

/**
 * The operation names one of clinic A's rows: it must be refused as not found (404), exactly as
 * for an id that exists nowhere, and leave clinic A unchanged.
 */
export interface NotFoundProbe extends ProbeBase {
  readonly expect: "notFound";
}

/**
 * The operation names one of clinic A's rows as a reference inside its input (a room or specialty
 * in a form body): it must be refused (4xx), exactly as for a reference that exists nowhere, and
 * leave clinic A unchanged. A validation error is fine here; telling the two apart is not.
 */
export interface RefusedProbe extends ProbeBase {
  readonly expect: "refused";
}

/**
 * The operation lists or summarises (no id of clinic A that it must resolve): it succeeds and its
 * result holds nothing of clinic A. Its positive control runs the same call inside clinic A and
 * must find clinic A's data there, so the probe is known to reach the rows it filters.
 */
export interface NoLeakProbe extends ProbeBase {
  readonly expect: "noLeak";
  /** Set only for operations that return no clinic data at all; says why. */
  readonly withoutPositiveControl?: string;
}

export type ServiceProbe = NotFoundProbe | RefusedProbe | NoLeakProbe;

/** A tag no clinic wrote, the phantom counterpart of a graph's tag. */
export function phantomTag(): string {
  return `ISO${generateUuidV7().replace(/-/g, "").slice(-10).toUpperCase()}`;
}

/** Phantom ids: the same shape as a graph, every id fresh, so none exists in any clinic. */
export function phantomIds(ids: ClinicGraphIds): ClinicGraphIds {
  const phantom: Record<string, string> = {};
  for (const key of Object.keys(ids)) {
    // An e-mail nobody has: a bare name is refused before any lookup (spec 05, D-E).
    phantom[key] = key.endsWith("Email") ? `${generateUuidV7()}@fantasma.test` : generateUuidV7();
  }
  return { ...ids, ...phantom };
}

/** `ids` that records every value a probe reads from it, so a service may echo them back. */
export function trackedIds(ids: ClinicGraphIds, read: Set<string>): ClinicGraphIds {
  return new Proxy(ids, {
    get(target, property, receiver) {
      const value: unknown = Reflect.get(target, property, receiver);
      if (typeof value === "string") {
        read.add(value);
      }
      return value;
    },
  });
}

export type ProbeOutcome =
  | { readonly kind: "resolved"; readonly value: unknown }
  | {
      readonly kind: "rejected";
      readonly name: string;
      readonly code: string | null;
      readonly statusCode: number | null;
      readonly message: string;
    };

function numberField(error: object, field: string): number | null {
  const value: unknown = Reflect.get(error, field);
  return typeof value === "number" ? value : null;
}

function stringField(error: object, field: string): string | null {
  const value: unknown = Reflect.get(error, field);
  return typeof value === "string" ? value : null;
}

/** Runs a probe and reduces a refusal to what an API client could tell apart. */
export async function outcomeOf(run: () => Promise<unknown>): Promise<ProbeOutcome> {
  try {
    return { kind: "resolved", value: await run() };
  } catch (error: unknown) {
    if (typeof error !== "object" || error === null) {
      return {
        kind: "rejected",
        name: typeof error,
        code: null,
        statusCode: null,
        message: String(error),
      };
    }
    return {
      kind: "rejected",
      name: error.constructor.name,
      code: stringField(error, "code"),
      statusCode: numberField(error, "statusCode") ?? numberField(error, "status"),
      message: error instanceof Error ? error.message : String(error),
    };
  }
}

/** The part of a refusal that must not differ between a foreign id and a phantom one. */
export function refusalIdentity(outcome: ProbeOutcome): string {
  return outcome.kind === "resolved"
    ? "resolved"
    : `${outcome.name}/${outcome.code ?? "-"}/${outcome.statusCode ?? "-"}`;
}
