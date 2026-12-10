import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { ZodError } from "zod";
import type { AppDatabase } from "@/db";
import * as schema from "@/db/schema";
import { auditLogs, professionals, users } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { createOnboardingLink, submitOnboardingRegistration } from "@/lib/onboarding/onboarding-service";
import {
  AllergyReportAlreadyReviewedError,
  AllergyReportNotFoundError,
  listPendingAllergyReports,
  reviewAllergyReport,
} from "./allergy-report-service";
import { listPatientAllergies } from "./clinical-service";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-allergy-reports",
};

const DUMMY_HASH =
  "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

describe("patient-reported allergies (allergy report service)", () => {
  let pool: Pool;
  let db: AppDatabase;
  let doctorActor: AuthActor;
  let secretaryActor: AuthActor;
  let psychologistActor: AuthActor;
  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);

  beforeAll(async () => {
    pool = new Pool({ connectionString: inject("testDatabaseUrl") });
    db = drizzle(pool, { schema });

    const doctorUserId = generateUuidV7();
    const secretaryUserId = generateUuidV7();
    const psychologistUserId = generateUuidV7();
    await db.insert(users).values([
      { id: doctorUserId, email: `ar-doc-${runSuffix}@clinicachang.test`, passwordHash: DUMMY_HASH, fullName: "Dra. Relato" },
      { id: secretaryUserId, email: `ar-sec-${runSuffix}@clinicachang.test`, passwordHash: DUMMY_HASH, fullName: "Secretária Relato" },
      { id: psychologistUserId, email: `ar-psy-${runSuffix}@clinicachang.test`, passwordHash: DUMMY_HASH, fullName: "Psicóloga Relato" },
    ]);
    const doctorProfessionalId = generateUuidV7();
    const psychologistProfessionalId = generateUuidV7();
    await db.insert(professionals).values([
      {
        id: doctorProfessionalId,
        userId: doctorUserId,
        councilType: "CRM",
        councilNumber: `AR${runSuffix.slice(0, 6)}`,
        councilUf: "BA",
        cboCode: "225125",
        signatureTitlePt: "Dra. Relato — CRM-BA",
      },
      {
        id: psychologistProfessionalId,
        userId: psychologistUserId,
        councilType: "CRP",
        councilNumber: `03/${runSuffix.slice(-6)}`,
        councilUf: "BA",
        cboCode: "251510",
        signatureTitlePt: "Psicóloga Relato — CRP-03",
      },
    ]);

    doctorActor = {
      userId: doctorUserId,
      roles: ["DOCTOR"],
      activeRole: "DOCTOR",
      isActive: true,
      professionalId: doctorProfessionalId,
      councilType: "CRM",
      councilNumber: `AR${runSuffix.slice(0, 6)}`,
      councilActive: true,
    };
    secretaryActor = {
      userId: secretaryUserId,
      roles: ["SECRETARY"],
      isActive: true,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    };
    psychologistActor = {
      userId: psychologistUserId,
      roles: ["PSYCHOLOGIST"],
      isActive: true,
      professionalId: psychologistProfessionalId,
      councilType: "CRP",
      councilNumber: `03/${runSuffix.slice(-6)}`,
      councilActive: true,
    };
  });

  afterAll(async () => {
    await pool.end();
  });

  /** A new patient who declared `reportedAllergies` in the public pre-registration. */
  async function patientWhoReported(reportedAllergies: string): Promise<{ patientId: string; reportId: string }> {
    const link = await createOnboardingLink(secretaryActor, {}, CLIENT_META, db);
    const submission = await submitOnboardingRegistration(
      link.token,
      {
        fullName: `Paciente Relato ${runSuffix}`,
        birthDate: "1991-07-20",
        biologicalSex: "FEMALE",
        motherName: "Mãe Relato",
        phone: "(71) 99555-0101",
        reportedAllergies,
        lgpdConsent: true,
      },
      CLIENT_META,
      db,
    );
    if (submission.patientId === null) {
      throw new Error("Expected onboarding to create a patient");
    }
    const [report] = await listPendingAllergyReports(doctorActor, submission.patientId, CLIENT_META, db);
    if (report === undefined) {
      throw new Error("Expected onboarding to create a pending allergy report");
    }
    return { patientId: submission.patientId, reportId: report.id };
  }

  async function reviewAuditsOf(reportId: string) {
    return db
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.resourceId, reportId), eq(auditLogs.action, "PATIENT_ALLERGY_REPORT_REVIEWED")));
  }

  /** Who got `ACCESS_DENIED` on this patient's allergy reports, sorted. */
  async function deniedActorsOn(patientId: string): Promise<(string | null)[]> {
    const denied = await db
      .select({ actorId: auditLogs.actorId })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.patientId, patientId),
          eq(auditLogs.action, "ACCESS_DENIED"),
          eq(auditLogs.resourceType, "patient_allergy_report"),
        ),
      );
    return denied.map((row) => row.actorId).sort();
  }

  it("shows pending reports only to whoever may read allergies, auditing the read and every denial", async () => {
    const { patientId } = await patientWhoReported("Dipirona e pólen");

    const reports = await listPendingAllergyReports(doctorActor, patientId, CLIENT_META, db);
    expect(reports.map(({ reportedText, source }) => ({ reportedText, source }))).toEqual([
      { reportedText: "Dipirona e pólen", source: "ONBOARDING" },
    ]);

    await expect(listPendingAllergyReports(secretaryActor, patientId, CLIENT_META, db)).rejects.toBeInstanceOf(
      AuthorizationError,
    );
    await expect(
      listPendingAllergyReports(psychologistActor, patientId, CLIENT_META, db),
    ).rejects.toBeInstanceOf(AuthorizationError);

    const readAudits = await db
      .select({ actorId: auditLogs.actorId, metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(and(eq(auditLogs.patientId, patientId), eq(auditLogs.action, "PATIENT_ALLERGY_REPORTS_VIEWED")));
    expect(readAudits).toContainEqual({ actorId: doctorActor.userId, metadata: { resultCount: 1 } });
    expect(await deniedActorsOn(patientId)).toEqual(
      [secretaryActor.userId, psychologistActor.userId].sort(),
    );
  });

  it("confirms a report into a recorded allergy exactly once, auditing who reviewed it", async () => {
    const { patientId, reportId } = await patientWhoReported("Dipirona e pólen");

    const reviewed = await reviewAllergyReport(
      doctorActor,
      patientId,
      reportId,
      {
        outcome: "CONFIRMED",
        allergies: [{ category: "MEDICATION", substance: "Dipirona", severity: "SEVERE", reaction: "Urticária" }],
      },
      CLIENT_META,
      db,
    );

    expect(reviewed.status).toBe("CONFIRMED");
    const allergies = await listPatientAllergies(doctorActor, patientId, CLIENT_META, db);
    expect(allergies.map(({ substance, severity, status }) => ({ substance, severity, status }))).toEqual([
      { substance: "Dipirona", severity: "SEVERE", status: "ACTIVE" },
    ]);
    expect(reviewed.confirmedAllergyIds).toEqual(allergies.map((allergy) => allergy.id));
    expect(await listPendingAllergyReports(doctorActor, patientId, CLIENT_META, db)).toEqual([]);

    const audits = await reviewAuditsOf(reportId);
    expect(audits).toHaveLength(1);
    expect(audits[0]?.actorId).toBe(doctorActor.userId);
    expect(audits[0]?.patientId).toBe(patientId);
    expect(audits[0]?.metadata).toEqual({ outcome: "CONFIRMED", confirmedAllergyCount: 1 });

    const secondReview = reviewAllergyReport(
      doctorActor,
      patientId,
      reportId,
      { outcome: "DISMISSED", reason: "Revisão duplicada" },
      CLIENT_META,
      db,
    );
    await expect(secondReview).rejects.toBeInstanceOf(AllergyReportAlreadyReviewedError);
    await expect(secondReview).rejects.toMatchObject({
      statusCode: 409,
      userMessagePtBr: "Este relato de alergia já foi revisado.",
    });
  });

  it("dismisses a report only with a reason, keeping the reason out of the audit log", async () => {
    const { patientId, reportId } = await patientWhoReported("Camarão");

    await expect(
      reviewAllergyReport(doctorActor, patientId, reportId, { outcome: "DISMISSED", reason: "  " }, CLIENT_META, db),
    ).rejects.toBeInstanceOf(ZodError);
    expect(await listPendingAllergyReports(doctorActor, patientId, CLIENT_META, db)).toHaveLength(1);

    const reviewed = await reviewAllergyReport(
      doctorActor,
      patientId,
      reportId,
      { outcome: "DISMISSED", reason: "Paciente nega alergia a camarão na consulta." },
      CLIENT_META,
      db,
    );

    expect(reviewed.status).toBe("DISMISSED");
    expect(await listPendingAllergyReports(doctorActor, patientId, CLIENT_META, db)).toEqual([]);
    expect(await listPatientAllergies(doctorActor, patientId, CLIENT_META, db)).toEqual([]);
    const audits = await reviewAuditsOf(reportId);
    expect(audits.map((audit) => audit.metadata)).toEqual([{ outcome: "DISMISSED" }]);
  });

  it("refuses reviews from anyone who may not record allergies, and reports of another patient", async () => {
    const { patientId, reportId } = await patientWhoReported("Látex");
    const other = await patientWhoReported("Iodo");

    await expect(
      reviewAllergyReport(
        secretaryActor,
        patientId,
        reportId,
        { outcome: "DISMISSED", reason: "Sem relevância clínica" },
        CLIENT_META,
        db,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);

    await expect(
      reviewAllergyReport(
        doctorActor,
        other.patientId,
        reportId,
        { outcome: "DISMISSED", reason: "Sem relevância clínica" },
        CLIENT_META,
        db,
      ),
    ).rejects.toBeInstanceOf(AllergyReportNotFoundError);
    expect(await reviewAuditsOf(reportId)).toEqual([]);
    expect(await deniedActorsOn(patientId)).toEqual([secretaryActor.userId]);
  });
});
