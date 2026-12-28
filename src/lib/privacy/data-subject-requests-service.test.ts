import { and, eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs, dataSubjectRequests, patients } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import { fulfilledValue, inDatabase, raceBehindLock, rejectionReason } from "@/test/concurrency";
import { adminActor, doctorActor, psychologistActor, secretaryActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import {
  createDataSubjectRequest,
  DataSubjectRequestConflictError,
  DataSubjectRequestNotFoundError,
  getDataSubjectRequestById,
  listDataSubjectRequests,
  updateDataSubjectRequest,
} from "./data-subject-requests-service";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "10.2.3.4",
  userAgent: "vitest-data-subject-requests",
};

describe("LGPD Art. 18 Data Subject Requests service (ticket 5)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let otherClinic: TestClinic;
  let admin: AuthActor;
  let secretary: AuthActor;
  let doctor: AuthActor;
  let psychologist: AuthActor;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    otherClinic = await createTestClinic(databases);

    admin = adminActor(await clinic.fixtures.user({ roles: ["ADMIN"] }));
    secretary = secretaryActor(await clinic.fixtures.user({ roles: ["SECRETARY"] }));
    const doc = await clinic.fixtures.professional({ councilType: "CRM" });
    doctor = doctorActor(doc);
    const psy = await clinic.fixtures.professional({ councilType: "CRP" });
    psychologist = psychologistActor(psy);
  });

  async function createNamedPatient(targetClinic: TestClinic, fullName: string): Promise<string> {
    const id = await targetClinic.fixtures.patient();
    await targetClinic.scope.run((tx) =>
      tx.update(patients).set({ fullName }).where(eq(patients.id, id)),
    );
    return id;
  }

  afterAll(async () => {
    await databases.end();
  });

  it("creates a request with 15-day Art. 19 II deadline and records a zero-PII audit log", async () => {
    const patientId = await createNamedPatient(clinic, "Maria Titular Criacao");

    const created = await createDataSubjectRequest(
      clinic.scope,
      admin,
      {
        patientId,
        rightType: "PORTABILITY",
        requestNotes: "Titular solicitou cópia estruturada dos dados.",
      },
      CLIENT_META,
    );

    expect(created.patientId).toBe(patientId);
    expect(created.patientFullName).toBe("Maria Titular Criacao");
    expect(created.rightType).toBe("PORTABILITY");
    expect(created.status).toBe("OPEN");
    expect(created.identityVerifiedAt).toBeNull();
    expect(created.identityVerificationMethod).toBeNull();
    expect(created.respondedAt).toBeNull();
    expect(created.isOverdue).toBe(false);

    const deltaDays = Math.round(
      (created.dueAt.getTime() - created.requestedAt.getTime()) / (24 * 60 * 60 * 1000),
    );
    expect(deltaDays).toBe(15);

    const audits = await clinic.scope.run((tx) =>
      tx
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.resourceId, created.id),
            eq(auditLogs.action, "DATA_SUBJECT_REQUEST_CREATED"),
          ),
        ),
    );
    expect(audits).toHaveLength(1);
    expect(audits[0]?.metadata).toEqual({
      rightType: "PORTABILITY",
      status: "OPEN",
      identityVerified: false,
    });
    expect(JSON.stringify(audits[0]?.metadata)).not.toContain("Maria Titular");
    expect(JSON.stringify(audits[0]?.metadata)).not.toContain("estruturada");
  });

  it("enforces identity verification and response summary before FULFILLED or DENIED, then locks closed requests", async () => {
    const patientId = await createNamedPatient(clinic, "Joao Titular Fluxo");
    const created = await createDataSubjectRequest(
      clinic.scope,
      admin,
      { patientId, rightType: "CONFIRMATION_ACCESS" },
      CLIENT_META,
    );

    // Cannot mark FULFILLED without identity verification
    await expect(
      updateDataSubjectRequest(
        clinic.scope,
        admin,
        created.id,
        { status: "FULFILLED", responseSummary: "Declaração entregue." },
        CLIENT_META,
      ),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "IDENTITY_VERIFICATION_REQUIRED",
    });

    // Move to IN_PROGRESS + verify identity
    const inProgress = await updateDataSubjectRequest(
      clinic.scope,
      admin,
      created.id,
      {
        status: "IN_PROGRESS",
        identityVerified: true,
        identityVerificationMethod: "RG conferido presencialmente na recepção",
      },
      CLIENT_META,
    );
    expect(inProgress.status).toBe("IN_PROGRESS");
    expect(inProgress.identityVerifiedAt).not.toBeNull();
    expect(inProgress.identityVerificationMethod).toBe("RG conferido presencialmente na recepção");
    expect(inProgress.handledByUserId).toBe(admin.userId);

    // Cannot mark DENIED without responseSummary
    await expect(
      updateDataSubjectRequest(clinic.scope, admin, created.id, { status: "DENIED" }, CLIENT_META),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "RESPONSE_SUMMARY_REQUIRED",
    });

    // Fulfill cleanly
    const fulfilled = await updateDataSubjectRequest(
      clinic.scope,
      admin,
      created.id,
      {
        status: "FULFILLED",
        responseSummary: "Declaração completa Art. 19 II entregue ao titular.",
      },
      CLIENT_META,
    );
    expect(fulfilled.status).toBe("FULFILLED");
    expect(fulfilled.respondedAt).not.toBeNull();
    expect(fulfilled.responseSummary).toBe("Declaração completa Art. 19 II entregue ao titular.");

    // Closed requests cannot be mutated further
    await expect(
      updateDataSubjectRequest(
        clinic.scope,
        admin,
        created.id,
        { status: "IN_PROGRESS" },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(DataSubjectRequestConflictError);

    const updateAudits = await clinic.scope.run((tx) =>
      tx
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.resourceId, created.id),
            eq(auditLogs.action, "DATA_SUBJECT_REQUEST_UPDATED"),
          ),
        ),
    );
    expect(updateAudits).toHaveLength(2);
    // Zero PII in audit metadata
    for (const entry of updateAudits) {
      const serialized = JSON.stringify(entry.metadata);
      expect(serialized).not.toContain("RG conferido");
      expect(serialized).not.toContain("Declaração completa");
    }
  });

  it("filters by status, overdue flag, and patient search while auditing counts only", async () => {
    const overduePatientId = await createNamedPatient(clinic, "Carlos Prazo Vencido");
    const recentPatientId = await createNamedPatient(clinic, "Beatriz Prazo Recente");

    const overdueReq = await createDataSubjectRequest(
      clinic.scope,
      admin,
      { patientId: overduePatientId, rightType: "CORRECTION" },
      CLIENT_META,
    );
    const recentReq = await createDataSubjectRequest(
      clinic.scope,
      admin,
      { patientId: recentPatientId, rightType: "SHARING_INFO" },
      CLIENT_META,
    );

    // Backdate overdueReq so requestedAt was 20 days ago and dueAt was 5 days ago
    await databases.owner.execute(
      sql`UPDATE data_subject_requests
          SET requested_at = now() - interval '20 days',
              due_at = now() - interval '5 days'
          WHERE id = ${overdueReq.id}`,
    );

    const overdueOnly = await listDataSubjectRequests(
      clinic.scope,
      admin,
      { overdue: true },
      CLIENT_META,
    );
    expect(overdueOnly.items.some((item) => item.id === overdueReq.id && item.isOverdue)).toBe(
      true,
    );
    expect(overdueOnly.items.some((item) => item.id === recentReq.id)).toBe(false);
    expect(overdueOnly.summary.overdueCount).toBeGreaterThanOrEqual(1);

    const searched = await listDataSubjectRequests(
      clinic.scope,
      admin,
      { q: "Beatriz Prazo Recente" },
      CLIENT_META,
    );
    expect(searched.items.map((item) => item.id)).toEqual([recentReq.id]);

    const listAudits = await clinic.scope.run((tx) =>
      tx
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.actorId, admin.userId),
            eq(auditLogs.action, "DATA_SUBJECT_REQUESTS_LISTED"),
          ),
        ),
    );
    expect(listAudits.length).toBeGreaterThanOrEqual(2);
    // Query string containing patient name must NEVER appear in audit metadata
    for (const entry of listAudits) {
      expect(JSON.stringify(entry.metadata)).not.toContain("Beatriz Prazo Recente");
    }
  });

  it("denies SECRETARY, DOCTOR-only, and PSYCHOLOGIST with 403 and audits ACCESS_DENIED", async () => {
    const patientId = await clinic.fixtures.patient();
    const created = await createDataSubjectRequest(
      clinic.scope,
      admin,
      { patientId, rightType: "OTHER" },
      CLIENT_META,
    );

    for (const nonAdmin of [secretary, doctor, psychologist]) {
      await expect(
        createDataSubjectRequest(
          clinic.scope,
          nonAdmin,
          { patientId, rightType: "OTHER" },
          CLIENT_META,
        ),
      ).rejects.toBeInstanceOf(AuthorizationError);
      await expect(
        listDataSubjectRequests(clinic.scope, nonAdmin, {}, CLIENT_META),
      ).rejects.toBeInstanceOf(AuthorizationError);
      await expect(
        getDataSubjectRequestById(clinic.scope, nonAdmin, created.id, CLIENT_META),
      ).rejects.toBeInstanceOf(AuthorizationError);
      await expect(
        updateDataSubjectRequest(
          clinic.scope,
          nonAdmin,
          created.id,
          { status: "IN_PROGRESS" },
          CLIENT_META,
        ),
      ).rejects.toBeInstanceOf(AuthorizationError);
    }

    const deniedAudits = await clinic.scope.run((tx) =>
      tx
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.action, "ACCESS_DENIED"),
            eq(auditLogs.resourceType, "data_subject_request"),
          ),
        ),
    );
    expect(deniedAudits.length).toBeGreaterThanOrEqual(12);
  });

  it("enforces RLS tenant isolation and blocks physical DELETE at the database layer", async () => {
    const foreignPatientId = await createNamedPatient(otherClinic, "Paciente Estrangeiro");
    const otherAdmin = adminActor(await otherClinic.fixtures.user({ roles: ["ADMIN"] }));
    const foreignReq = await createDataSubjectRequest(
      otherClinic.scope,
      otherAdmin,
      { patientId: foreignPatientId, rightType: "CONFIRMATION_ACCESS" },
      CLIENT_META,
    );

    // Clinic A cannot create on clinic B's patient, nor read/update clinic B's request
    await expect(
      createDataSubjectRequest(
        clinic.scope,
        admin,
        { patientId: foreignPatientId, rightType: "CONFIRMATION_ACCESS" },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(PatientNotFoundError);
    await expect(
      getDataSubjectRequestById(clinic.scope, admin, foreignReq.id, CLIENT_META),
    ).rejects.toBeInstanceOf(DataSubjectRequestNotFoundError);
    await expect(
      updateDataSubjectRequest(
        clinic.scope,
        admin,
        foreignReq.id,
        { status: "IN_PROGRESS" },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(DataSubjectRequestNotFoundError);
    await expect(
      getDataSubjectRequestById(clinic.scope, admin, generateUuidV7(), CLIENT_META),
    ).rejects.toBeInstanceOf(DataSubjectRequestNotFoundError);

    // DB trigger refuses DELETE even for the schema owner
    const ownPatientId = await clinic.fixtures.patient();
    const ownReq = await createDataSubjectRequest(
      clinic.scope,
      admin,
      { patientId: ownPatientId, rightType: "CONSENT_REVOCATION" },
      CLIENT_META,
    );
    await expect(
      databases.owner.execute(sql`DELETE FROM data_subject_requests WHERE id = ${ownReq.id}`),
    ).rejects.toThrow();

    const stillThere = await clinic.scope.run((tx) =>
      tx
        .select({ id: dataSubjectRequests.id })
        .from(dataSubjectRequests)
        .where(eq(dataSubjectRequests.id, ownReq.id)),
    );
    expect(stillThere).toHaveLength(1);
  });

  it("serializes two concurrent closures: one wins and the other gets 409", async () => {
    const patientId = await clinic.fixtures.patient();
    const req = await createDataSubjectRequest(
      clinic.scope,
      admin,
      {
        patientId,
        rightType: "CONFIRMATION_ACCESS",
        identityVerificationMethod: "CNH presencial",
      },
      CLIENT_META,
    );

    const close = () =>
      updateDataSubjectRequest(
        clinic.scope,
        admin,
        req.id,
        { status: "FULFILLED", responseSummary: "Atendida com sucesso." },
        CLIENT_META,
      );

    const outcomes = await raceBehindLock({
      observer: databases.owner,
      open: inDatabase(databases.owner),
      hold: (tx) =>
        tx.execute(
          sql`SELECT id FROM data_subject_requests WHERE id = ${req.id} FOR NO KEY UPDATE`,
        ),
      racers: [close, close],
    });

    expect(fulfilledValue(outcomes[0])).toBeTruthy();
    expect(rejectionReason(outcomes[1])).toMatchObject({
      statusCode: 409,
      code: "DATA_SUBJECT_REQUEST_ALREADY_CLOSED",
    });
  });
});
