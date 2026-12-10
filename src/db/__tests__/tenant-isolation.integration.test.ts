import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { psychologyRecords, rooms } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { extractPgErrorCode } from "@/db/pg-error";
import { GLOBAL_TABLES } from "@/test/tenancy-classification";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";

const INSUFFICIENT_PRIVILEGE = "42501";

describe("tenant isolation in expand (legacy) mode (clinica_chang_test)", () => {
  let databases: TestDatabases;
  let clinicA: TestClinic;
  let clinicB: TestClinic;
  let clinicTables: readonly string[];
  let psychologistA: { readonly userId: string; readonly professionalId: string };
  let psychologyRecordA: string;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinicA = await createTestClinic(databases);
    clinicB = await createTestClinic(databases);

    // Clinic A gets a small graph through its own scope; clinic B keeps only its own rows.
    const graph = await clinicA.fixtures.encounterGraph();
    await clinicA.fixtures.auditEvent({ patientId: graph.patientId });
    psychologistA = await clinicA.fixtures.professional({ councilType: "CRP" });
    psychologyRecordA = await clinicA.fixtures.psychologyRecord({
      psychologistId: psychologistA.professionalId,
      patientId: graph.patientId,
      encounterId: (
        await clinicA.fixtures.encounter({
          patientId: graph.patientId,
          professionalId: psychologistA.professionalId,
          specialtyId: await clinicA.fixtures.specialty({ recordDomain: "PSYCHOLOGY" }),
          roomId: graph.roomId,
        })
      ),
    });
    await clinicB.fixtures.encounterGraph();

    const tables = await databases.owner.execute<{ table_name: string }>(sql`
      SELECT c.relname AS table_name
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
      ORDER BY 1`);
    clinicTables = tables.rows
      .map((row) => row.table_name)
      .filter((table) => !GLOBAL_TABLES.has(table));
  });

  afterAll(async () => {
    await databases.end();
  });

  async function countOfClinic(table: string, clinicId: string, scope?: TestClinic): Promise<number> {
    const query = sql`SELECT count(*)::int AS rows FROM ${sql.identifier(table)} WHERE clinic_id = ${clinicId}`;
    if (scope === undefined) {
      const result = await databases.app.execute<{ rows: number }>(query);
      return result.rows[0]?.rows ?? 0;
    }
    return scope.scope.run(async (tx) => {
      const result = await tx.execute<{ rows: number }>(query);
      return result.rows[0]?.rows ?? 0;
    });
  }

  it("hides every row of clinic A from clinic B's scope, in every clinic table", async () => {
    const leaks: string[] = [];
    for (const table of clinicTables) {
      if ((await countOfClinic(table, clinicA.clinicId, clinicB)) !== 0) {
        leaks.push(table);
      }
    }

    expect(clinicTables.length).toBeGreaterThan(25);
    expect(leaks).toEqual([]);
  });

  it("still shows clinic A's rows to the app role when no scope is open (legacy mode)", async () => {
    const hidden: string[] = [];
    for (const table of clinicTables) {
      const owner = await databases.owner.execute<{ rows: number }>(
        sql`SELECT count(*)::int AS rows FROM ${sql.identifier(table)} WHERE clinic_id = ${clinicA.clinicId}`,
      );
      // Psychology rows also need the psychologist's own scope, as before multi-tenancy.
      if (table.startsWith("psychology_")) {
        continue;
      }
      if ((owner.rows[0]?.rows ?? 0) !== (await countOfClinic(table, clinicA.clinicId))) {
        hidden.push(table);
      }
    }

    expect(await countOfClinic("patients", clinicA.clinicId)).toBeGreaterThan(0);
    expect(await countOfClinic("audit_logs", clinicA.clinicId)).toBeGreaterThan(0);
    expect(hidden).toEqual([]);
  });

  it("shows clinic A its own rows inside its scope", async () => {
    expect(await countOfClinic("patients", clinicA.clinicId, clinicA)).toBe(1);
    expect(await countOfClinic("encounters", clinicA.clinicId, clinicA)).toBe(2);
    expect(await countOfClinic("audit_logs", clinicA.clinicId, clinicA)).toBe(1);
  });

  it("files an insert without clinic_id under the clinic of the open scope", async () => {
    const roomId = generateUuidV7();

    const inserted = await clinicB.scope.run((tx) =>
      tx
        .insert(rooms)
        .values({ id: roomId, code: `R${roomId.slice(-12)}`, namePt: "Sala B" })
        .returning({ clinicId: rooms.clinicId }),
    );

    expect(inserted).toEqual([{ clinicId: clinicB.clinicId }]);
  });

  it("rejects an insert inside clinic B's scope that names clinic A", async () => {
    const roomId = generateUuidV7();

    const error = await clinicB.scope
      .run((tx) =>
        tx.insert(rooms).values({
          id: roomId,
          clinicId: clinicA.clinicId,
          code: `R${roomId.slice(-12)}`,
          namePt: "Sala intrusa",
        }),
      )
      .then(
        () => null,
        (rejection: unknown) => rejection,
      );

    expect(extractPgErrorCode(error)).toBe(INSUFFICIENT_PRIVILEGE);
    const [stored] = await databases.owner.select().from(rooms).where(eq(rooms.id, roomId));
    expect(stored).toBeUndefined();
  });

  it("lets clinic A see only itself in clinics, and all clinics without a scope", async () => {
    const visible = await clinicA.scope.run(async (tx) => {
      const result = await tx.execute<{ id: string }>(
        sql`SELECT id FROM clinics WHERE id IN (${clinicA.clinicId}, ${clinicB.clinicId})`,
      );
      return result.rows.map((row) => row.id);
    });
    const unscoped = await databases.app.execute<{ id: string }>(
      sql`SELECT id FROM clinics WHERE id IN (${clinicA.clinicId}, ${clinicB.clinicId})`,
    );

    expect(visible).toEqual([clinicA.clinicId]);
    expect(unscoped.rows).toHaveLength(2);
  });

  describe("psychology: clinic AND psychologist", () => {
    async function recordsVisibleTo(clinic: TestClinic): Promise<readonly string[]> {
      return clinic.scope.run(async (tx) => {
        await tx.execute(
          sql`SELECT set_config('app.psychologist_id', ${psychologistA.professionalId}, true)`,
        );
        const rows = await tx
          .select({ id: psychologyRecords.id })
          .from(psychologyRecords)
          .where(eq(psychologyRecords.psychologistId, psychologistA.professionalId));
        return rows.map((row) => row.id);
      });
    }

    async function ownershipSeenFrom(clinic: TestClinic): Promise<number> {
      return clinic.scope.run(async (tx) => {
        const result = await tx.execute(
          sql`SELECT * FROM psychology_record_ownership(${psychologyRecordA})`,
        );
        return result.rows.length;
      });
    }

    it("shows the psychologist her records inside her clinic and her own scope", async () => {
      expect(await recordsVisibleTo(clinicA)).toEqual([psychologyRecordA]);
      expect(await ownershipSeenFrom(clinicA)).toBe(1);
    });

    it("shows her no record, not even ownership metadata, from another clinic's scope", async () => {
      expect(await recordsVisibleTo(clinicB)).toEqual([]);
      expect(await ownershipSeenFrom(clinicB)).toBe(0);
    });
  });
});
