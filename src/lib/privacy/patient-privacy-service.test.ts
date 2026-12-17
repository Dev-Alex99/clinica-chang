import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { auditLogs, patientPrivacyRecords } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import { fulfilledValue, inDatabase, raceBehindLock, rejectionReason } from "@/test/concurrency";
import { adminActor, secretaryActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { PRIVACY_TEXT_VERSION } from "./privacy-record-kinds";
import {
  getPatientPrivacy,
  PrivacyRecordConflictError,
  recordPatientPrivacy,
} from "./patient-privacy-service";
import type { RecordPatientPrivacyInput } from "./patient-privacy-service";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "10.1.2.3",
  userAgent: "vitest-patient-privacy",
};

function statusOf(
  summary: Awaited<ReturnType<typeof getPatientPrivacy>>,
  subject: "PRIVACY_NOTICE" | "REMINDERS" | "IMAGE_USE",
) {
  return summary.subjects.find((entry) => entry.subject === subject);
}

describe("Patient privacy records at the reception (legal tickets 1-2)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let otherClinic: TestClinic;
  let secretary: AuthActor;
  let admin: AuthActor;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    otherClinic = await createTestClinic(databases);
    secretary = secretaryActor(await clinic.fixtures.user({ roles: ["SECRETARY"] }));
    admin = adminActor(await clinic.fixtures.user({ roles: ["ADMIN"] }));
  });

  afterAll(async () => {
    await databases.end();
  });

  it("shows 'sem registro' for a patient without any record, and audits the read", async () => {
    const patientId = await clinic.fixtures.patient();

    const summary = await getPatientPrivacy(clinic.scope, secretary, patientId, CLIENT_META);

    expect(summary.subjects.map((entry) => [entry.subject, entry.status])).toEqual([
      ["PRIVACY_NOTICE", "NONE"],
      ["REMINDERS", "NONE"],
      ["IMAGE_USE", "NONE"],
    ]);
    expect(summary.history).toEqual([]);
    const audits = await clinic.scope.run((tx) =>
      tx
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.patientId, patientId),
            eq(auditLogs.action, "PATIENT_PRIVACY_RECORDS_VIEWED"),
          ),
        ),
    );
    expect(audits).toHaveLength(1);
  });

  it("records the acknowledgement and a consent with the staff member as actor, then a revocation appended", async () => {
    const patientId = await clinic.fixtures.patient();

    const recorded = await recordPatientPrivacy(
      clinic.scope,
      secretary,
      patientId,
      {
        declarant: "GUARDIAN",
        events: [
          { subject: "PRIVACY_NOTICE", action: "ACKNOWLEDGED" },
          { subject: "REMINDERS", action: "GRANTED" },
        ],
      },
      CLIENT_META,
    );
    expect(statusOf(recorded, "PRIVACY_NOTICE")).toMatchObject({
      status: "ACKNOWLEDGED",
      channel: "RECEPTION",
      declarant: "GUARDIAN",
      textVersion: PRIVACY_TEXT_VERSION,
    });
    expect(statusOf(recorded, "REMINDERS")?.status).toBe("GRANTED");
    expect(statusOf(recorded, "IMAGE_USE")?.status).toBe("NONE");

    const revoked = await recordPatientPrivacy(
      clinic.scope,
      secretary,
      patientId,
      { declarant: "PATIENT", events: [{ subject: "REMINDERS", action: "REVOKED" }] },
      CLIENT_META,
    );
    expect(statusOf(revoked, "REMINDERS")?.status).toBe("REVOKED");
    expect(revoked.history[0]).toMatchObject({ subject: "REMINDERS", action: "REVOKED" });
    expect(revoked.history.map((entry) => `${entry.subject}:${entry.action}`).sort()).toEqual([
      "PRIVACY_NOTICE:ACKNOWLEDGED",
      "REMINDERS:GRANTED",
      "REMINDERS:REVOKED",
    ]);

    const rows = await clinic.scope.run((tx) =>
      tx.select().from(patientPrivacyRecords).where(eq(patientPrivacyRecords.patientId, patientId)),
    );
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.recordedByUserId).toBe(secretary.userId);
      expect(row.channel).toBe("RECEPTION");
      expect(row.ipAddress).toBeNull();
    }

    const audits = await clinic.scope.run((tx) =>
      tx
        .select()
        .from(auditLogs)
        .where(
          and(eq(auditLogs.patientId, patientId), eq(auditLogs.action, "PATIENT_PRIVACY_RECORDED")),
        ),
    );
    expect(audits).toHaveLength(2);
    expect(audits[0]?.actorId).toBe(secretary.userId);
  });

  it("refuses a revocation of a consent that is not granted and a second grant with 409", async () => {
    const patientId = await clinic.fixtures.patient();
    await expect(
      recordPatientPrivacy(
        clinic.scope,
        secretary,
        patientId,
        { declarant: "PATIENT", events: [{ subject: "IMAGE_USE", action: "REVOKED" }] },
        CLIENT_META,
      ),
    ).rejects.toMatchObject({ statusCode: 409, code: "PRIVACY_CONSENT_NOT_GRANTED" });

    await recordPatientPrivacy(
      clinic.scope,
      secretary,
      patientId,
      { declarant: "PATIENT", events: [{ subject: "IMAGE_USE", action: "GRANTED" }] },
      CLIENT_META,
    );
    await expect(
      recordPatientPrivacy(
        clinic.scope,
        secretary,
        patientId,
        { declarant: "PATIENT", events: [{ subject: "IMAGE_USE", action: "GRANTED" }] },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(PrivacyRecordConflictError);
  });

  it("rejects an action that does not fit the subject, and duplicate subjects, with a ZodError", async () => {
    const patientId = await clinic.fixtures.patient();
    const invalid: RecordPatientPrivacyInput["events"][] = [
      [{ subject: "PRIVACY_NOTICE", action: "GRANTED" }],
      [{ subject: "REMINDERS", action: "ACKNOWLEDGED" }],
      [
        { subject: "REMINDERS", action: "GRANTED" },
        { subject: "REMINDERS", action: "REVOKED" },
      ],
      [],
    ];
    for (const events of invalid) {
      await expect(
        recordPatientPrivacy(
          clinic.scope,
          secretary,
          patientId,
          { declarant: "PATIENT", events },
          CLIENT_META,
        ),
      ).rejects.toBeInstanceOf(ZodError);
    }
  });

  it("lets ADMIN read but not record, and answers another clinic's patient with 404", async () => {
    const patientId = await clinic.fixtures.patient();
    await expect(
      getPatientPrivacy(clinic.scope, admin, patientId, CLIENT_META),
    ).resolves.toBeTruthy();
    await expect(
      recordPatientPrivacy(
        clinic.scope,
        admin,
        patientId,
        { declarant: "PATIENT", events: [{ subject: "PRIVACY_NOTICE", action: "ACKNOWLEDGED" }] },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);

    const foreignPatientId = await otherClinic.fixtures.patient();
    await expect(
      getPatientPrivacy(clinic.scope, secretary, foreignPatientId, CLIENT_META),
    ).rejects.toBeInstanceOf(PatientNotFoundError);
    await expect(
      recordPatientPrivacy(
        clinic.scope,
        secretary,
        generateUuidV7(),
        { declarant: "PATIENT", events: [{ subject: "PRIVACY_NOTICE", action: "ACKNOWLEDGED" }] },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(PatientNotFoundError);
  });

  it("keeps the records append-only: the database refuses UPDATE and DELETE", async () => {
    const patientId = await clinic.fixtures.patient();
    await recordPatientPrivacy(
      clinic.scope,
      secretary,
      patientId,
      { declarant: "PATIENT", events: [{ subject: "PRIVACY_NOTICE", action: "ACKNOWLEDGED" }] },
      CLIENT_META,
    );
    await expect(
      databases.owner.execute(
        sql`UPDATE patient_privacy_records SET declarant = 'GUARDIAN' WHERE patient_id = ${patientId}`,
      ),
    ).rejects.toThrow();
    await expect(
      databases.owner.execute(
        sql`DELETE FROM patient_privacy_records WHERE patient_id = ${patientId}`,
      ),
    ).rejects.toThrow();
  });

  it("serializes two simultaneous first grants: one succeeds, the other is a 409", async () => {
    const patientId = await clinic.fixtures.patient();
    const grant = () =>
      recordPatientPrivacy(
        clinic.scope,
        secretary,
        patientId,
        { declarant: "PATIENT", events: [{ subject: "REMINDERS", action: "GRANTED" }] },
        CLIENT_META,
      );
    const outcomes = await raceBehindLock({
      observer: databases.owner,
      open: inDatabase(databases.owner),
      hold: (tx) =>
        tx.execute(sql`SELECT id FROM patients WHERE id = ${patientId} FOR NO KEY UPDATE`),
      racers: [grant, grant],
    });
    expect(fulfilledValue(outcomes[0])).toBeTruthy();
    expect(rejectionReason(outcomes[1])).toMatchObject({ statusCode: 409 });
  });

  it("refuses a revocation racing a revocation that committed first with 409", async () => {
    const patientId = await clinic.fixtures.patient();
    await recordPatientPrivacy(
      clinic.scope,
      secretary,
      patientId,
      { declarant: "PATIENT", events: [{ subject: "IMAGE_USE", action: "GRANTED" }] },
      CLIENT_META,
    );
    const [racing] = await raceBehindLock({
      observer: databases.owner,
      open: inDatabase(databases.owner),
      // What another revocation does, held open: lock the patient and append the revocation.
      hold: async (tx) => {
        await tx.execute(sql`SELECT id FROM patients WHERE id = ${patientId} FOR NO KEY UPDATE`);
        await tx.insert(patientPrivacyRecords).values({
          clinicId: clinic.clinicId,
          patientId,
          subject: "IMAGE_USE",
          action: "REVOKED",
          textVersion: PRIVACY_TEXT_VERSION,
          channel: "RECEPTION",
          declarant: "PATIENT",
          recordedByUserId: secretary.userId,
        });
      },
      racers: [
        () =>
          recordPatientPrivacy(
            clinic.scope,
            secretary,
            patientId,
            { declarant: "PATIENT", events: [{ subject: "IMAGE_USE", action: "REVOKED" }] },
            CLIENT_META,
          ),
      ],
    });
    expect(rejectionReason(racing)).toMatchObject({
      statusCode: 409,
      code: "PRIVACY_CONSENT_NOT_GRANTED",
    });
  });
});
