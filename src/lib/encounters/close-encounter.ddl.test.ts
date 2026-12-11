import { randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  auditLogs,
  clinicalRecords,
  encounters,
  internalReferrals,
  patientConditions,
  observations,
} from "@/db/schema";
import type { RequestClientMetadata } from "@/lib/auth/session";
import {
  consultInProgress,
  ensureCloseTestCid,
  waitingPatient,
} from "@/test/close-encounter-fixtures";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { closeEncounter } from "./close-encounter-service";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-close-encounter-ddl",
};

describe("closeEncounter is one transaction (spec 03, D10, ticket 16)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    await ensureCloseTestCid(databases);
  });

  afterAll(async () => {
    await databases.end();
  });

  it("when finishing fails after the signature, nothing is signed, measured, promoted, suggested, audited or called", async () => {
    const consult = await consultInProgress(clinic, CLIENT_META);
    const waiting = await waitingPatient(clinic, databases, consult.graph);
    const db = databases.owner;

    // The last step of the transaction (FINISHED) fails at the database for this encounter only.
    const failure = `fail_close_${randomBytes(5).toString("hex")}`;
    await db.execute(
      sql.raw(
        `CREATE FUNCTION ${failure}() RETURNS trigger LANGUAGE plpgsql AS $$
         BEGIN
           IF NEW.id = '${consult.graph.encounterId}'::uuid AND NEW.status = 'FINISHED' THEN
             RAISE EXCEPTION 'simulated failure while finishing the encounter';
           END IF;
           RETURN NEW;
         END $$`,
      ),
    );
    await db.execute(
      sql.raw(
        `CREATE TRIGGER ${failure} BEFORE UPDATE ON encounters FOR EACH ROW EXECUTE FUNCTION ${failure}()`,
      ),
    );

    try {
      await expect(
        closeEncounter(
          clinic.scope,
          consult.doctor,
          consult.graph.encounterId,
          {
            recordExpectedUpdatedAt: consult.recordUpdatedAt,
            encounterVersion: consult.encounterVersion,
            followUp: { days: 30 },
            promotePrimaryCid: true,
            callNext: true,
          },
          CLIENT_META,
        ),
      ).rejects.toSatisfy((error: unknown) =>
        /simulated failure while finishing/.test(
          String(
            error instanceof Error && error.cause instanceof Error ? error.cause.message : error,
          ),
        ),
      );
    } finally {
      await db.execute(sql.raw(`DROP TRIGGER ${failure} ON encounters`));
      await db.execute(sql.raw(`DROP FUNCTION ${failure}()`));
    }

    const [record] = await db
      .select({
        status: clinicalRecords.status,
        signedAt: clinicalRecords.signedAt,
        contentHash: clinicalRecords.contentHash,
      })
      .from(clinicalRecords)
      .where(eq(clinicalRecords.id, consult.graph.clinicalRecordId));
    expect(record).toEqual({ status: "DRAFT", signedAt: null, contentHash: null });

    const statuses = await db
      .select({ id: encounters.id, status: encounters.status })
      .from(encounters)
      .where(eq(encounters.patientId, consult.graph.patientId));
    expect(statuses).toEqual([{ id: consult.graph.encounterId, status: "IN_PROGRESS" }]);
    const [next] = await db
      .select({ status: encounters.status })
      .from(encounters)
      .where(eq(encounters.id, waiting));
    expect(next?.status).toBe("WAITING");

    expect(
      await db
        .select()
        .from(observations)
        .where(eq(observations.clinicalRecordId, consult.graph.clinicalRecordId)),
    ).toEqual([]);
    expect(
      await db
        .select()
        .from(patientConditions)
        .where(eq(patientConditions.sourceClinicalRecordId, consult.graph.clinicalRecordId)),
    ).toEqual([]);
    expect(
      await db
        .select()
        .from(internalReferrals)
        .where(eq(internalReferrals.sourceEncounterId, consult.graph.encounterId)),
    ).toEqual([]);
    expect(
      await db
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.patientId, consult.graph.patientId),
            eq(auditLogs.action, "CLINICAL_RECORD_SIGNED"),
          ),
        ),
    ).toEqual([]);
  });

  it("reports a failed call of the next patient as such, after the close committed (review I9)", async () => {
    const consult = await consultInProgress(clinic, CLIENT_META);
    const waiting = await waitingPatient(clinic, databases, consult.graph);
    const db = databases.owner;

    // Calling the next patient fails at the database, after the close's transaction committed.
    const failure = `fail_call_next_${randomBytes(5).toString("hex")}`;
    await db.execute(
      sql.raw(
        `CREATE FUNCTION ${failure}() RETURNS trigger LANGUAGE plpgsql AS $$
         BEGIN
           IF NEW.id = '${waiting}'::uuid AND NEW.status = 'CALLED' THEN
             RAISE EXCEPTION 'simulated failure while calling the next patient';
           END IF;
           RETURN NEW;
         END $$`,
      ),
    );
    await db.execute(
      sql.raw(
        `CREATE TRIGGER ${failure} BEFORE UPDATE ON encounters FOR EACH ROW EXECUTE FUNCTION ${failure}()`,
      ),
    );

    let result: Awaited<ReturnType<typeof closeEncounter>>;
    try {
      result = await closeEncounter(
        clinic.scope,
        consult.doctor,
        consult.graph.encounterId,
        {
          recordExpectedUpdatedAt: consult.recordUpdatedAt,
          encounterVersion: consult.encounterVersion,
          followUp: null,
          promotePrimaryCid: false,
          callNext: true,
        },
        CLIENT_META,
      );
    } finally {
      await db.execute(sql.raw(`DROP TRIGGER ${failure} ON encounters`));
      await db.execute(sql.raw(`DROP FUNCTION ${failure}()`));
    }

    expect(result).toMatchObject({
      encounter: { status: "FINISHED" },
      nextCalled: null,
      callNextFailed: true,
    });
    const [record] = await db
      .select({ status: clinicalRecords.status })
      .from(clinicalRecords)
      .where(eq(clinicalRecords.id, consult.graph.clinicalRecordId));
    expect(record?.status).toBe("SIGNED");
    const [next] = await db
      .select({ status: encounters.status })
      .from(encounters)
      .where(eq(encounters.id, waiting));
    expect(next?.status).toBe("WAITING");
  });
});
