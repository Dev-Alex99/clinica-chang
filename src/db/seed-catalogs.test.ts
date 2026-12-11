import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { asPlatformDb } from "@/db";
import type { PlatformDb } from "@/db";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { CID_CIAP_CATALOG_PATH, loadCidCiapCatalog } from "@/lib/catalogs/cid-ciap-catalog-file";
import { createClinicalRecord, signClinicalRecord } from "@/lib/clinical/clinical-service";
import { getPatientSummary } from "@/lib/clinical/patient-summary-service";
import { doctorActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import type { Cid10CatalogEntry } from "@/lib/catalogs/cid-ciap-catalog-file";
import { fulfilledValue, inDatabase, raceBehindLock } from "@/test/concurrency";
import { OWNER_ROLE } from "@/test/database-owner";
import * as schema from "./schema";
import { cid10Codes } from "./schema";
import { syncCid10Catalog, syncReferenceCatalogs } from "./seed-catalogs";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-catalog-sync",
};
const catalog = loadCidCiapCatalog(resolve(process.cwd(), CID_CIAP_CATALOG_PATH));

/**
 * The deploy bootstrap's catalog sync (spec 04, D9). The global setup already synced the shared test
 * database, so each run here meets an up-to-date table and must leave it as it is.
 */
describe("CID-10 catalog sync", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let graph: EncounterGraph;
  let doctor: AuthActor;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    graph = await clinic.fixtures.encounterGraph();
    doctor = doctorActor(graph);
  });

  afterAll(async () => {
    await databases.end();
  });

  it("changes nothing when run twice over the same catalog", async () => {
    const first = await databases.owner.transaction((tx) => syncReferenceCatalogs(tx, catalog));
    const second = await databases.owner.transaction((tx) => syncReferenceCatalogs(tx, catalog));

    expect(first).toEqual({ cid10: { inserted: 0, updated: 0, retired: 0 }, ciap2Inserted: 0 });
    expect(second).toEqual(first);
    const [n390] = await databases.owner
      .select()
      .from(cid10Codes)
      .where(eq(cid10Codes.code, "N39.0"));
    expect(n390).toMatchObject({
      isActive: true,
      searchText:
        "infeccao do trato urinario de localizacao nao especificada itu infeccao urinaria",
    });
    const [n40] = await databases.owner.select().from(cid10Codes).where(eq(cid10Codes.code, "N40"));
    expect(n40?.sexRestriction).toBe("MALE");
  });

  describe("two deploys syncing at once", () => {
    // Each deploy holds a connection of its own: the holder, two racers, and the observer's pool.
    let deploys: { readonly db: PlatformDb; end(): Promise<void> };

    beforeAll(() => {
      const pool = new Pool({
        connectionString: inject("testDatabaseUrl"),
        max: 3,
        options: `-c role=${OWNER_ROLE}`,
      });
      deploys = { db: asPlatformDb(drizzle(pool, { schema })), end: () => pool.end() };
    });

    afterAll(async () => {
      await deploys.end();
    });

    function catalogWith(code: string): readonly Cid10CatalogEntry[] {
      return [
        ...catalog.cid10,
        {
          code,
          descriptionPt: "Código novo do DATASUS",
          category: code.slice(0, 3),
          chapter: "XXII",
        },
      ];
    }

    function syncRacer(entries: readonly Cid10CatalogEntry[]) {
      return () => deploys.db.transaction((tx) => syncCid10Catalog(tx, entries));
    }

    it("inserts a new code once when two syncs add it at the same time", async () => {
      const added = `T${randomBytes(3).toString("hex").toUpperCase()}`;
      const entries = catalogWith(added);

      const outcomes = await raceBehindLock({
        observer: databases.owner,
        open: inDatabase(deploys.db),
        hold: (tx) => syncCid10Catalog(tx, entries),
        racers: [syncRacer(entries), syncRacer(entries)],
      });

      expect(outcomes.map(fulfilledValue)).toEqual([
        { inserted: 0, updated: 0, retired: 0 },
        { inserted: 0, updated: 0, retired: 0 },
      ]);
      const rows = await databases.owner
        .select()
        .from(cid10Codes)
        .where(eq(cid10Codes.code, added));
      expect(rows.map((row) => row.isActive)).toEqual([true]);
      // Leave the shared table as the bundled catalog has it.
      await databases.owner.transaction((tx) => syncCid10Catalog(tx, catalog.cid10));
    });

    it("lets the later deploy win when one drops a code while the other still lists it", async () => {
      const contested = `T${randomBytes(3).toString("hex").toUpperCase()}`;
      await databases.owner.transaction((tx) => syncCid10Catalog(tx, catalogWith(contested)));

      const outcomes = await raceBehindLock({
        observer: databases.owner,
        open: inDatabase(deploys.db),
        hold: (tx) => syncCid10Catalog(tx, catalog.cid10),
        racers: [syncRacer(catalogWith(contested))],
      });

      expect(outcomes.map(fulfilledValue)).toEqual([{ inserted: 0, updated: 1, retired: 0 }]);
      const [row] = await databases.owner
        .select()
        .from(cid10Codes)
        .where(eq(cid10Codes.code, contested));
      expect(row?.isActive).toBe(true);
      await databases.owner.transaction((tx) => syncCid10Catalog(tx, catalog.cid10));
    });
  });

  it("loads a code's synonyms into the searchable text and updates them on the next deploy, without a migration (review I10)", async () => {
    const code = `T${randomBytes(3).toString("hex").toUpperCase()}`;
    const entry = {
      code,
      descriptionPt: "Código de teste",
      category: code.slice(0, 3),
      chapter: "XXII",
    };

    await databases.owner.transaction((tx) =>
      syncCid10Catalog(tx, [...catalog.cid10, { ...entry, synonyms: ["Sinônimo A"] }]),
    );
    const [loaded] = await databases.owner
      .select()
      .from(cid10Codes)
      .where(eq(cid10Codes.code, code));
    expect(loaded).toMatchObject({
      descriptionPt: "Código de teste",
      synonyms: ["Sinônimo A"],
      searchText: "codigo de teste sinonimo a",
    });

    const changed = await databases.owner.transaction((tx) =>
      syncCid10Catalog(tx, [...catalog.cid10, { ...entry, synonyms: ["Outro nome"] }]),
    );
    expect(changed).toEqual({ inserted: 0, updated: 1, retired: 0 });
    const [updated] = await databases.owner
      .select()
      .from(cid10Codes)
      .where(eq(cid10Codes.code, code));
    expect(updated?.searchText).toBe("codigo de teste outro nome");

    await databases.owner.transaction((tx) => syncCid10Catalog(tx, catalog.cid10));
  });

  it("deactivates a code the catalog drops, and a signed record keeps showing its code and description", async () => {
    const dropped = `T${randomBytes(3).toString("hex").toUpperCase()}`;
    await databases.owner.insert(cid10Codes).values({
      code: dropped,
      descriptionPt: "Código retirado pelo DATASUS",
      category: dropped.slice(0, 3),
    });
    const patientId = await clinic.fixtures.patient();
    const encounterOf = () =>
      clinic.fixtures.encounter({
        patientId,
        professionalId: graph.professionalId,
        specialtyId: graph.specialtyId,
        roomId: graph.roomId,
      });
    const record = await createClinicalRecord(
      clinic.scope,
      doctor,
      {
        encounterId: await encounterOf(),
        subjective: "Consulta antes da atualização do catálogo.",
        primaryCid10Code: dropped,
        specialtyPayload: { specialty: "CLINICA_GERAL", schemaVersion: 2, values: {} },
      },
      CLIENT_META,
    );
    await signClinicalRecord(clinic.scope, doctor, record.id, CLIENT_META);

    const result = await databases.owner.transaction((tx) => syncCid10Catalog(tx, catalog.cid10));

    expect(result).toEqual({ inserted: 0, updated: 0, retired: 1 });
    const [row] = await databases.owner
      .select()
      .from(cid10Codes)
      .where(eq(cid10Codes.code, dropped));
    expect(row?.isActive).toBe(false);
    const summary = await getPatientSummary(
      clinic.scope,
      doctor,
      patientId,
      { encounterId: await encounterOf() },
      CLIENT_META,
    );
    expect(summary.medical?.lastVisit?.primaryCid10).toEqual({
      code: dropped,
      description: "Código retirado pelo DATASUS",
    });
  });
});
