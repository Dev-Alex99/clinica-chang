import { eq, sql, TransactionRollbackError } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { encounters, psychologyRecords, rooms } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { extractPgErrorCode } from "@/db/pg-error";
import { GLOBAL_TABLES, MIXED_TABLES } from "@/test/tenancy-classification";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";

const INSUFFICIENT_PRIVILEGE = "42501";
const NOT_NULL_VIOLATION = "23502";
const FOREIGN_KEY_VIOLATION = "23503";

async function rejectionOf(operation: () => Promise<unknown>): Promise<unknown> {
  return operation().then(
    () => null,
    (rejection: unknown) => rejection,
  );
}

describe("strict tenant isolation (clinica_chang_test)", () => {
  let databases: TestDatabases;
  let clinicA: TestClinic;
  let clinicB: TestClinic;
  let clinicTables: readonly string[];
  let psychologistA: { readonly userId: string; readonly professionalId: string };
  let psychologyRecordA: string;
  let graphA: Awaited<ReturnType<TestClinic["fixtures"]["encounterGraph"]>>;
  let graphB: Awaited<ReturnType<TestClinic["fixtures"]["encounterGraph"]>>;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinicA = await createTestClinic(databases);
    clinicB = await createTestClinic(databases);

    // Clinic A gets a small graph through its own scope; clinic B keeps only its own rows.
    const graph = await clinicA.fixtures.encounterGraph();
    graphA = graph;
    await clinicA.fixtures.auditEvent({ patientId: graph.patientId });
    psychologistA = await clinicA.fixtures.professional({ councilType: "CRP" });
    psychologyRecordA = await clinicA.fixtures.psychologyRecord({
      psychologistId: psychologistA.professionalId,
      patientId: graph.patientId,
      encounterId: await clinicA.fixtures.encounter({
        patientId: graph.patientId,
        professionalId: psychologistA.professionalId,
        specialtyId: await clinicA.fixtures.specialty({ recordDomain: "PSYCHOLOGY" }),
        roomId: graph.roomId,
      }),
    });
    graphB = await clinicB.fixtures.encounterGraph();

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

  async function countOfClinic(
    table: string,
    clinicId: string,
    scope?: TestClinic,
  ): Promise<number> {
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

  it("shows the app role no row of any clinic table when no scope is open", async () => {
    const visible: string[] = [];
    for (const table of clinicTables) {
      // audit_logs also holds platform events (clinic_id NULL), which are visible without a scope.
      const clinicRows = MIXED_TABLES.has(table) ? sql` WHERE clinic_id IS NOT NULL` : sql``;
      const result = await databases.app.execute<{ rows: number }>(
        sql`SELECT count(*)::int AS rows FROM ${sql.identifier(table)}${clinicRows}`,
      );
      if ((result.rows[0]?.rows ?? 0) !== 0) {
        visible.push(table);
      }
    }

    expect(await countOfClinic("patients", clinicA.clinicId, clinicA)).toBe(1);
    expect(visible).toEqual([]);
  });

  it("refuses an insert into a clinic table outside any scope: the policy stops the app role, NOT NULL the owner", async () => {
    const insertRoom = (database: TestDatabases["app"]) => {
      const roomId = generateUuidV7();
      return database
        .insert(rooms)
        .values({ id: roomId, code: `R${roomId.slice(-12)}`, namePt: "Sala sem clínica" });
    };

    expect(extractPgErrorCode(await rejectionOf(() => insertRoom(databases.app)))).toBe(
      INSUFFICIENT_PRIVILEGE,
    );
    expect(extractPgErrorCode(await rejectionOf(() => insertRoom(databases.owner)))).toBe(
      NOT_NULL_VIOLATION,
    );
  });

  it("refuses an encounter of clinic A that references a patient of clinic B, even as the owner without RLS", async () => {
    const crossClinicEncounter = (patientId: string) => ({
      id: generateUuidV7(),
      clinicId: clinicA.clinicId,
      patientId,
      professionalId: graphA.professionalId,
      specialtyId: graphA.specialtyId,
      roomId: graphA.roomId,
      queueNumber: "X1",
      checkedInBy: graphA.userId,
    });

    const asOwner = await rejectionOf(() =>
      databases.owner.insert(encounters).values(crossClinicEncounter(graphB.patientId)),
    );
    const inScope = await rejectionOf(() =>
      clinicA.scope.run((tx) =>
        tx.insert(encounters).values(crossClinicEncounter(graphB.patientId)),
      ),
    );

    expect(extractPgErrorCode(asOwner)).toBe(FOREIGN_KEY_VIOLATION);
    expect(extractPgErrorCode(inScope)).toBe(FOREIGN_KEY_VIOLATION);
  });

  it("shows clinic A its own rows inside its scope", async () => {
    expect(await countOfClinic("patients", clinicA.clinicId, clinicA)).toBe(1);
    expect(await countOfClinic("encounters", clinicA.clinicId, clinicA)).toBe(2);
    // Its PLATFORM_CLINIC_CREATED event, written when the clinic was provisioned, and the fixture's.
    expect(await countOfClinic("audit_logs", clinicA.clinicId, clinicA)).toBe(2);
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

  it("lets clinic A see only itself in clinics, and no clinic without a scope", async () => {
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
    expect(unscoped.rows).toEqual([]);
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

    it("reports no ownership metadata without a clinic scope", async () => {
      const result = await databases.app.execute(
        sql`SELECT * FROM psychology_record_ownership(${psychologyRecordA})`,
      );

      expect(result.rows).toEqual([]);
    });
  });

  it("binds the table owner too: a clinic table owned by a role without BYPASSRLS shows it nothing unscoped", async () => {
    // Real tables belong to clinica_chang_owner, which has BYPASSRLS; a probe table owned by an
    // ordinary role shows that enable_tenant_isolation forces the policies on the owner.
    const ownerRole = `tenancy_probe_owner_${generateUuidV7().replace(/-/g, "").slice(-12)}`;
    let visibleToOwner: {
      readonly unscoped?: number | undefined;
      readonly scoped?: number | undefined;
    } = {};
    await databases.owner
      .transaction(async (tx) => {
        await tx.execute(
          sql`CREATE ROLE ${sql.identifier(ownerRole)} NOLOGIN NOSUPERUSER NOBYPASSRLS`,
        );
        // The schema owner may hand the table only to a role it is a member of, which can create in public.
        await tx.execute(sql`GRANT ${sql.identifier(ownerRole)} TO CURRENT_USER`);
        await tx.execute(sql`GRANT CREATE ON SCHEMA public TO ${sql.identifier(ownerRole)}`);
        await tx.execute(sql`
        CREATE TABLE tenancy_probe_forced (
          id uuid PRIMARY KEY,
          clinic_id uuid NOT NULL DEFAULT app_current_clinic_id() REFERENCES clinics(id)
        )`);
        await tx.execute(sql`CALL enable_tenant_isolation('tenancy_probe_forced')`);
        await tx.execute(
          sql`INSERT INTO tenancy_probe_forced VALUES (${generateUuidV7()}, ${clinicA.clinicId})`,
        );
        await tx.execute(
          sql`ALTER TABLE tenancy_probe_forced OWNER TO ${sql.identifier(ownerRole)}`,
        );
        await tx.execute(sql`SET LOCAL ROLE ${sql.identifier(ownerRole)}`);
        const unscoped = await tx.execute<{ rows: number }>(
          sql`SELECT count(*)::int AS rows FROM tenancy_probe_forced`,
        );
        await tx.execute(sql`SELECT set_config('app.clinic_id', ${clinicA.clinicId}, true)`);
        const scoped = await tx.execute<{ rows: number }>(
          sql`SELECT count(*)::int AS rows FROM tenancy_probe_forced`,
        );
        visibleToOwner = { unscoped: unscoped.rows[0]?.rows, scoped: scoped.rows[0]?.rows };
        // Leaves no probe table or role behind.
        tx.rollback();
      })
      .catch((rejection: unknown) => {
        if (!(rejection instanceof TransactionRollbackError)) {
          throw rejection;
        }
      });

    expect(visibleToOwner).toEqual({ unscoped: 0, scoped: 1 });
  });
});
