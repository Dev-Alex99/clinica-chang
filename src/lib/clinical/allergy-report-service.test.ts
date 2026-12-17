import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { auditLogs } from "@/db/schema";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import {
  createOnboardingLink,
  submitOnboardingRegistration,
} from "@/lib/onboarding/onboarding-service";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import { grantTestChartAccess } from "@/test/chart-access";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import {
  AllergyReportAlreadyReviewedError,
  AllergyReportNotFoundError,
  listPendingAllergyReports,
  reviewAllergyReport,
} from "./allergy-report-service";
import { listPatientAllergies } from "./allergies-service";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-allergy-reports",
};

async function clinicalActor(clinic: TestClinic, councilType: "CRM" | "CRP"): Promise<AuthActor> {
  const { userId, professionalId } = await clinic.fixtures.professional({ councilType });
  return {
    userId,
    roles: [councilType === "CRM" ? "DOCTOR" : "PSYCHOLOGIST"],
    ...(councilType === "CRM" ? { activeRole: "DOCTOR" as const } : {}),
    isActive: true,
    professionalId,
    councilType,
    councilNumber: "TESTE-123",
    councilActive: true,
  };
}

describe("patient-reported allergies (allergy report service)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let otherClinic: TestClinic;
  let doctorActor: AuthActor;
  let secretaryActor: AuthActor;
  let psychologistActor: AuthActor;
  let doctorOfOtherClinic: AuthActor;
  const runSuffix = String(Date.now());

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    otherClinic = await createTestClinic(databases);
    doctorActor = await clinicalActor(clinic, "CRM");
    psychologistActor = await clinicalActor(clinic, "CRP");
    secretaryActor = {
      userId: await clinic.fixtures.user({ roles: ["SECRETARY"] }),
      roles: ["SECRETARY"],
      isActive: true,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    };
    doctorOfOtherClinic = await clinicalActor(otherClinic, "CRM");
  });

  afterAll(async () => {
    await databases.end();
  });

  /** A new patient who declared `reportedAllergies` in the public pre-registration. */
  async function patientWhoReported(
    reportedAllergies: string,
  ): Promise<{ patientId: string; reportId: string }> {
    const link = await createOnboardingLink(clinic.scope, secretaryActor, {}, CLIENT_META);
    const submission = await submitOnboardingRegistration(
      link.token,
      {
        fullName: `Paciente Relato ${runSuffix}`,
        birthDate: "1991-07-20",
        biologicalSex: "FEMALE",
        motherName: "Mãe Relato",
        phone: "(71) 99555-0101",
        reportedAllergies,
        privacyNoticeAcknowledged: true,
      },
      CLIENT_META,
      databases.app,
    );
    if (submission.patientId === null) {
      throw new Error("Expected onboarding to create a patient");
    }
    await grantTestChartAccess(clinic.scope, doctorActor, submission.patientId);
    const [report] = await listPendingAllergyReports(
      clinic.scope,
      doctorActor,
      submission.patientId,
      CLIENT_META,
    );
    if (report === undefined) {
      throw new Error("Expected onboarding to create a pending allergy report");
    }
    return { patientId: submission.patientId, reportId: report.id };
  }

  async function reviewAuditsOf(reportId: string) {
    return clinic.scope.run((tx) =>
      tx
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.resourceId, reportId),
            eq(auditLogs.action, "PATIENT_ALLERGY_REPORT_REVIEWED"),
          ),
        ),
    );
  }

  /** Who got `ACCESS_DENIED` on this patient's allergy reports, sorted. */
  async function deniedActorsOn(patientId: string): Promise<(string | null)[]> {
    const denied = await clinic.scope.run((tx) =>
      tx
        .select({ actorId: auditLogs.actorId })
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.patientId, patientId),
            eq(auditLogs.action, "ACCESS_DENIED"),
            eq(auditLogs.resourceType, "patient_allergy_report"),
          ),
        ),
    );
    return denied.map((row) => row.actorId).sort();
  }

  it("shows pending reports only to whoever may read allergies, auditing the read and every denial", async () => {
    const { patientId } = await patientWhoReported("Dipirona e pólen");

    const reports = await listPendingAllergyReports(
      clinic.scope,
      doctorActor,
      patientId,
      CLIENT_META,
    );
    expect(reports.map(({ reportedText, source }) => ({ reportedText, source }))).toEqual([
      { reportedText: "Dipirona e pólen", source: "ONBOARDING" },
    ]);

    await expect(
      listPendingAllergyReports(clinic.scope, secretaryActor, patientId, CLIENT_META),
    ).rejects.toBeInstanceOf(AuthorizationError);
    await expect(
      listPendingAllergyReports(clinic.scope, psychologistActor, patientId, CLIENT_META),
    ).rejects.toBeInstanceOf(AuthorizationError);

    const readAudits = await clinic.scope.run((tx) =>
      tx
        .select({ actorId: auditLogs.actorId, metadata: auditLogs.metadata })
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.patientId, patientId),
            eq(auditLogs.action, "PATIENT_ALLERGY_REPORTS_VIEWED"),
          ),
        ),
    );
    expect(readAudits).toContainEqual({
      actorId: doctorActor.userId,
      metadata: { resultCount: 1 },
    });
    expect(await deniedActorsOn(patientId)).toEqual(
      [secretaryActor.userId, psychologistActor.userId].sort(),
    );
  });

  it("confirms a report into a recorded allergy exactly once, auditing who reviewed it", async () => {
    const { patientId, reportId } = await patientWhoReported("Dipirona e pólen");

    const reviewed = await reviewAllergyReport(
      clinic.scope,
      doctorActor,
      patientId,
      reportId,
      {
        outcome: "CONFIRMED",
        allergies: [
          {
            category: "MEDICATION",
            substance: "Dipirona",
            severity: "SEVERE",
            reaction: "Urticária",
          },
        ],
      },
      CLIENT_META,
    );

    expect(reviewed.status).toBe("CONFIRMED");
    const allergies = await listPatientAllergies(clinic.scope, doctorActor, patientId, CLIENT_META);
    expect(
      allergies.map(({ substance, severity, status }) => ({ substance, severity, status })),
    ).toEqual([{ substance: "Dipirona", severity: "SEVERE", status: "ACTIVE" }]);
    expect(reviewed.confirmedAllergyIds).toEqual(allergies.map((allergy) => allergy.id));
    expect(
      await listPendingAllergyReports(clinic.scope, doctorActor, patientId, CLIENT_META),
    ).toEqual([]);

    const audits = await reviewAuditsOf(reportId);
    expect(audits).toHaveLength(1);
    expect(audits[0]?.actorId).toBe(doctorActor.userId);
    expect(audits[0]?.patientId).toBe(patientId);
    expect(audits[0]?.metadata).toEqual({ outcome: "CONFIRMED", confirmedAllergyCount: 1 });

    const secondReview = reviewAllergyReport(
      clinic.scope,
      doctorActor,
      patientId,
      reportId,
      { outcome: "DISMISSED", reason: "Revisão duplicada" },
      CLIENT_META,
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
      reviewAllergyReport(
        clinic.scope,
        doctorActor,
        patientId,
        reportId,
        { outcome: "DISMISSED", reason: "  " },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(ZodError);
    expect(
      await listPendingAllergyReports(clinic.scope, doctorActor, patientId, CLIENT_META),
    ).toHaveLength(1);

    const reviewed = await reviewAllergyReport(
      clinic.scope,
      doctorActor,
      patientId,
      reportId,
      { outcome: "DISMISSED", reason: "Paciente nega alergia a camarão na consulta." },
      CLIENT_META,
    );

    expect(reviewed.status).toBe("DISMISSED");
    expect(
      await listPendingAllergyReports(clinic.scope, doctorActor, patientId, CLIENT_META),
    ).toEqual([]);
    expect(await listPatientAllergies(clinic.scope, doctorActor, patientId, CLIENT_META)).toEqual(
      [],
    );
    const audits = await reviewAuditsOf(reportId);
    expect(audits.map((audit) => audit.metadata)).toEqual([{ outcome: "DISMISSED" }]);
  });

  it("refuses reviews from anyone who may not record allergies, and reports of another patient", async () => {
    const { patientId, reportId } = await patientWhoReported("Látex");
    const other = await patientWhoReported("Iodo");

    await expect(
      reviewAllergyReport(
        clinic.scope,
        secretaryActor,
        patientId,
        reportId,
        { outcome: "DISMISSED", reason: "Sem relevância clínica" },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);

    await expect(
      reviewAllergyReport(
        clinic.scope,
        doctorActor,
        other.patientId,
        reportId,
        { outcome: "DISMISSED", reason: "Sem relevância clínica" },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(AllergyReportNotFoundError);
    expect(await reviewAuditsOf(reportId)).toEqual([]);
    expect(await deniedActorsOn(patientId)).toEqual([secretaryActor.userId]);
  });

  it("answers NotFound when another clinic lists or reviews this clinic's reports, and changes nothing", async () => {
    const { patientId, reportId } = await patientWhoReported("Penicilina");

    await expect(
      listPendingAllergyReports(otherClinic.scope, doctorOfOtherClinic, patientId, CLIENT_META),
    ).rejects.toBeInstanceOf(PatientNotFoundError);
    await expect(
      reviewAllergyReport(
        otherClinic.scope,
        doctorOfOtherClinic,
        patientId,
        reportId,
        { outcome: "DISMISSED", reason: "Tentativa de outra clínica" },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(PatientNotFoundError);

    expect(
      await listPendingAllergyReports(clinic.scope, doctorActor, patientId, CLIENT_META),
    ).toHaveLength(1);
    expect(await reviewAuditsOf(reportId)).toEqual([]);
  });
});
