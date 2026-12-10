import { randomInt } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { AppDatabase } from "@/db";
import * as schema from "@/db/schema";
import { auditLogs, professionals, users } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { listPendingAllergyReports, reviewAllergyReport } from "@/lib/clinical/allergy-report-service";
import { createOnboardingLink, submitOnboardingRegistration } from "@/lib/onboarding/onboarding-service";
import { buildValidCpf } from "@/test/cpf";
import { extractPdfRawStreamText } from "@/test/pdf-text";
import { exportPatientIntegralProntuarioPdf } from "./prontuario-export";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-prontuario-export-allergy-reports",
};

describe("LGPD integral export: allergies the patient reported", () => {
  let pool: Pool;
  let db: AppDatabase;
  let doctorActor: AuthActor;
  let secretaryActor: AuthActor;
  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);
  const doctorName = `Dra. Exporta Relato ${runSuffix}`;
  const patientCpf = buildValidCpf(randomInt(100_000_000, 999_999_999));

  beforeAll(async () => {
    pool = new Pool({ connectionString: inject("testDatabaseUrl") });
    db = drizzle(pool, { schema });

    const doctorUserId = generateUuidV7();
    const secretaryUserId = generateUuidV7();
    const doctorProfessionalId = generateUuidV7();
    await db.insert(users).values([
      { id: doctorUserId, email: `xr-doc-${runSuffix}@clinicachang.test`, passwordHash: "hash", fullName: doctorName },
      { id: secretaryUserId, email: `xr-sec-${runSuffix}@clinicachang.test`, passwordHash: "hash", fullName: "Recepção" },
    ]);
    await db.insert(professionals).values({
      id: doctorProfessionalId,
      userId: doctorUserId,
      councilType: "CRM",
      councilNumber: `XR${runSuffix.slice(0, 6)}`,
      councilUf: "BA",
      cboCode: "225125",
      signatureTitlePt: "Dra. Exporta — CRM-BA",
    });

    doctorActor = {
      userId: doctorUserId,
      roles: ["DOCTOR"],
      activeRole: "DOCTOR",
      isActive: true,
      professionalId: doctorProfessionalId,
      councilType: "CRM",
      councilNumber: `XR${runSuffix.slice(0, 6)}`,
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
  });

  afterAll(async () => {
    await pool.end();
  });

  /**
   * One public pre-registration of the same patient declaring `reportedAllergies`. Only the first
   * creates the patient; the later ones match it by CPF and do not reveal its id.
   */
  async function preRegister(reportedAllergies: string): Promise<string | null> {
    const link = await createOnboardingLink(secretaryActor, {}, CLIENT_META, db);
    const submission = await submitOnboardingRegistration(
      link.token,
      {
        cpf: patientCpf,
        fullName: `Paciente Relato Export ${runSuffix}`,
        birthDate: "1988-03-02",
        biologicalSex: "FEMALE",
        motherName: "Mãe Relato Export",
        phone: "(71) 99555-0202",
        reportedAllergies,
        lgpdConsent: true,
      },
      CLIENT_META,
      db,
    );
    return submission.patientId;
  }

  it("lists every report with its review status, who reviewed it and the dismiss reason", async () => {
    const pendingText = `DIPIRONA-RELATO-${runSuffix}`;
    const dismissedText = `CAMARAO-RELATO-${runSuffix}`;
    const confirmedText = `PENICILINA-RELATO-${runSuffix}`;
    const patientId = await preRegister(pendingText);
    if (patientId === null) throw new Error("Expected the first pre-registration to create the patient");
    await preRegister(dismissedText);
    await preRegister(confirmedText);

    const pending = await listPendingAllergyReports(doctorActor, patientId, CLIENT_META, db);
    const idOf = (text: string): string => {
      const report = pending.find((item) => item.reportedText === text);
      if (report === undefined) throw new Error(`Missing report ${text}`);
      return report.id;
    };
    await reviewAllergyReport(
      doctorActor,
      patientId,
      idOf(dismissedText),
      { outcome: "DISMISSED", reason: "Paciente nega a alergia." },
      CLIENT_META,
      db,
    );
    await reviewAllergyReport(
      doctorActor,
      patientId,
      idOf(confirmedText),
      {
        outcome: "CONFIRMED",
        allergies: [
          { category: "MEDICATION", substance: `AMOXICILINA-${runSuffix}`, severity: "SEVERE", status: "ACTIVE" },
        ],
      },
      CLIENT_META,
      db,
    );

    const result = await exportPatientIntegralProntuarioPdf(doctorActor, patientId, CLIENT_META, db);
    const text = await extractPdfRawStreamText(result.pdfBytes);

    expect(text).toContain("Relatadas pelo paciente (3)");
    expect(text).toContain(`${pendingText} [Status: Pendente de verificação]`);
    expect(text).toContain(`${dismissedText} [Status: Descartada]`);
    expect(text).toContain("Motivo do descarte: Paciente nega a alergia.");
    expect(text).toContain(`${confirmedText} [Status: Confirmada]`);
    expect(text).toContain(`Registrada como: AMOXICILINA-${runSuffix}`);
    expect(text).toContain(`Revisada por ${doctorName}`);

    const [audit] = await db
      .select({ metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(and(eq(auditLogs.action, "PATIENT_RECORD_EXPORTED"), eq(auditLogs.patientId, patientId)));
    expect(audit?.metadata).toMatchObject({ allergiesCount: 1, allergyReportsCount: 3 });
  });
});
