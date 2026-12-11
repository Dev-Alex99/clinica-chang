import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";
import type { PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { formatDateInClinicTimezone } from "@/lib/appointments/appointment-schemas";
import { LocalFilesystemAttachmentStorage } from "@/lib/attachments/attachment-service";
import { LocalFilesystemObjectStore } from "@/lib/storage/local-object-store";
import { createTestClinic, openTestDatabases } from "../test-clinic";
import type { TestDatabases } from "../test-clinic";
import { listClinicTables } from "./catalog-probes";
import { buildClinicGraph } from "./clinic-graph";
import type { ClinicGraph, ClinicGraphIds } from "./clinic-graph";
import {
  changedTables,
  clinicFootprint,
  clinicIdentifiers,
  findLeaks,
  serializeOutcome,
} from "./clinic-footprint";
import type { ClinicFootprint } from "./clinic-footprint";
import { SERVICE_PROBES } from "./probes";
import { outcomeOf, phantomIds, phantomTag, refusalIdentity, trackedIds } from "./service-probe";
import type { ProbeOutcome, ProbeWorld, ServiceProbe } from "./service-probe";

/**
 * Acceptance gate of spec 02 (ticket 10), service half: every public operation of the clinic
 * services, run by an actor of clinic B with clinic A's ids, is refused as not found (exactly as
 * for ids that exist nowhere) or returns nothing of clinic A, and clinic A is left unchanged.
 * Probes live in `./probes`; the coverage test demands one for every clinic service export.
 */
describe("cross-tenant isolation: every clinic service operation (clinica_chang_test)", () => {
  let databases: TestDatabases;
  let owner: Pool;
  let storageDir: string;
  let graphA: ClinicGraph;
  let graphB: ClinicGraph;
  let clinicTables: readonly string[];
  let victim: { readonly identifiers: ReadonlySet<string>; readonly markers: readonly string[] };
  let worldParts: Pick<ProbeWorld, "documentStore" | "attachmentStorage" | "today" | "platformDb">;

  async function asOwner<T>(read: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await owner.connect();
    try {
      return await read(client);
    } finally {
      client.release();
    }
  }

  function footprintOfA(): Promise<ClinicFootprint> {
    return asOwner((client) => clinicFootprint(client, clinicTables, graphA.clinic.clinicId));
  }

  /** The world of `actor`'s clinic, aimed at `target` (whose reads are recorded in `read`). */
  function worldOf(
    actor: ClinicGraph,
    target: { readonly ids: ClinicGraphIds; readonly tag: string },
    read: Set<string>,
  ): ProbeWorld {
    return {
      ...worldParts,
      scope: actor.clinic.scope,
      actors: actor.actors,
      own: actor.ids,
      target: trackedIds(target.ids, read),
      get targetTag() {
        read.add(target.tag);
        return target.tag;
      },
    };
  }

  function describeOutcome(outcome: ProbeOutcome): string {
    return outcome.kind === "resolved"
      ? "resolved"
      : `${refusalIdentity(outcome)}: ${outcome.message}`;
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    owner = new Pool({ connectionString: inject("testDatabaseUrl"), max: 2 });
    storageDir = await mkdtemp(join(tmpdir(), "clinica-chang-isolation-"));
    worldParts = {
      documentStore: new LocalFilesystemObjectStore(
        join(storageDir, "documents"),
        "isolation-documents",
      ),
      attachmentStorage: new LocalFilesystemAttachmentStorage(
        join(storageDir, "attachments"),
        "isolation-attachments",
      ),
      today: formatDateInClinicTimezone(new Date()),
      platformDb: databases.app,
    };
    graphA = await buildClinicGraph(await createTestClinic(databases));
    graphB = await buildClinicGraph(await createTestClinic(databases));
    clinicTables = await asOwner((client) => listClinicTables(client));
    const names = await asOwner((client) =>
      client.query<{ display_name: string; legal_name: string }>(
        "SELECT display_name, legal_name FROM clinics WHERE id = $1",
        [graphA.clinic.clinicId],
      ),
    );
    victim = {
      identifiers: await asOwner((client) =>
        clinicIdentifiers(client, clinicTables, graphA.clinic.clinicId, new Set()),
      ),
      markers: [graphA.tag, ...names.rows.flatMap((row) => [row.display_name, row.legal_name])],
    };
  });

  afterAll(async () => {
    await owner.end();
    await databases.end();
    await rm(storageDir, { recursive: true, force: true });
  });

  it.each(
    SERVICE_PROBES.map((probe) => ({ title: `${probe.operation.name}: ${probe.scenario}`, probe })),
  )("$title", async ({ probe }: { readonly probe: ServiceProbe }) => {
    const before = await footprintOfA();
    const echoed = new Set<string>();
    const foreign = await outcomeOf(() =>
      probe.run(worldOf(graphB, { ids: graphA.ids, tag: graphA.tag }, echoed)),
    );
    const phantom = await outcomeOf(() =>
      probe.run(worldOf(graphB, { ids: phantomIds(graphA.ids), tag: phantomTag() }, new Set())),
    );
    const after = await footprintOfA();

    expect(changedTables(before, after), "clinic A tables changed by clinic B's call").toEqual([]);
    if (probe.expect === "notFound") {
      expect(foreign.kind === "rejected" ? foreign.statusCode : describeOutcome(foreign)).toBe(404);
      expect(refusalIdentity(foreign), "refusal differs from a phantom id's").toBe(
        refusalIdentity(phantom),
      );
      return;
    }
    if (probe.expect === "refused") {
      const status = foreign.kind === "rejected" ? foreign.statusCode : null;
      expect(status !== null && status >= 400 && status < 500, describeOutcome(foreign)).toBe(true);
      expect(refusalIdentity(foreign), "refusal differs from a phantom reference's").toBe(
        refusalIdentity(phantom),
      );
      return;
    }
    expect(describeOutcome(foreign)).toBe("resolved");
    expect(describeOutcome(phantom)).toBe("resolved");
    const leaks =
      foreign.kind === "resolved" ? findLeaks(serializeOutcome(foreign.value), victim, echoed) : [];
    expect(leaks, "clinic A data in clinic B's result").toEqual([]);
    if (probe.withoutPositiveControl !== undefined) {
      return;
    }
    const ownEchoes = new Set<string>();
    const control = await outcomeOf(() =>
      probe.run(worldOf(graphA, { ids: graphA.ids, tag: graphA.tag }, ownEchoes)),
    );
    expect(describeOutcome(control)).toBe("resolved");
    const found =
      control.kind === "resolved"
        ? findLeaks(serializeOutcome(control.value), victim, ownEchoes)
        : [];
    expect(
      found.length,
      "positive control: the same call inside clinic A shows none of A's data",
    ).toBeGreaterThan(0);
  });
});
