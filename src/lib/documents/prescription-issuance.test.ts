import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { and, eq } from "drizzle-orm";
import { ZodError } from "zod";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppDatabase } from "@/db";
import {
  auditLogs,
  clinicalDocuments,
  clinics,
  encounters,
  patientAllergyReports,
  patientOnboardingLinks,
  patients,
  professionals,
  rooms,
  specialties,
  users,
} from "@/db/schema";
import type { ClinicalDocument } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import type { TenantScope } from "@/db/tenant-scope";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestDatabases } from "@/test/test-clinic";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { createPatientAllergy } from "@/lib/clinical/allergies-service";
import {
  createPatientMedication,
  updatePatientMedication,
} from "@/lib/clinical/medications-service";
import { LocalFilesystemObjectStore } from "@/lib/storage/local-object-store";
import { extractPdfRawStreamText } from "@/test/pdf-text";
import {
  createClinicalDocument,
  downloadClinicalDocumentPdf,
  listClinicalDocuments,
} from "./document-service";
import type { CreateClinicalDocumentInput } from "./document-service";
import {
  PrescriptionIssuanceRejectedError,
  PrescriptionSafetyAckRequiredError,
} from "./prescription-issuance-policy";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-prescription-issuance",
};

const AMOXICILLIN = "Amoxicilina 500 mg (cápsula)";
const JUSTIFICATION = "Dessensibilização realizada; benefício supera o risco.";

function isoDateShiftedFromToday(days: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bahia" }).format(
    new Date(Date.now() + days * 86_400_000),
  );
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

const FULL_ADDRESS = {
  addressStreet: "Rua das Flores",
  addressNumber: "10",
  addressNeighborhood: "Centro",
  addressCity: "Pau Brasil",
  addressUf: "BA",
  addressCep: "45890000",
};

const SERTRALINE_ITEM = {
  medication: "Cloridrato de Sertralina 50 mg (comprimido)",
  catalogId: "med-sertralina-50",
  dosage: "1 comprimido",
  frequency: "1x ao dia, pela manhã",
  quantity: "1 caixa (30 comprimidos)",
  duration: { kind: "DAYS", days: 30 },
} as const;

async function legalRejection(issue: Promise<unknown>): Promise<PrescriptionIssuanceRejectedError> {
  const error: unknown = await issue.then(
    () => null,
    (rejection: unknown) => rejection,
  );
  if (!(error instanceof PrescriptionIssuanceRejectedError)) {
    throw new Error("Expected the prescription to be rejected by the issuance policy");
  }
  return error;
}

async function issueRejection(
  issue: Promise<unknown>,
): Promise<PrescriptionSafetyAckRequiredError> {
  const error: unknown = await issue.then(
    () => null,
    (rejection: unknown) => rejection,
  );
  if (!(error instanceof PrescriptionSafetyAckRequiredError)) {
    throw new Error(
      "Expected the prescription to be rejected with PRESCRIPTION_SAFETY_ACK_REQUIRED",
    );
  }
  return error;
}

describe("prescription issuance safety (server-side)", () => {
  let databases: TestDatabases;
  let scope: TenantScope;
  let db: AppDatabase;
  let tempDir: string;
  let documentStore: LocalFilesystemObjectStore;
  let doctorActor: AuthActor;
  let doctorProfId: string;
  let secretaryUserId: string;
  let specialtyId: string;
  let roomId: string;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);

  beforeAll(async () => {
    databases = openTestDatabases();
    db = databases.owner;
    scope = (await createTestClinic(databases)).scope;
    tempDir = await mkdtemp(join(tmpdir(), "clinica-chang-rx-safety-"));
    documentStore = new LocalFilesystemObjectStore(join(tempDir, "documents"), "test-documents");

    const doctorUserId = generateUuidV7();
    secretaryUserId = generateUuidV7();
    await scope.run((tx) =>
      tx.insert(users).values([
        {
          id: doctorUserId,
          email: `rx-doc-${runSuffix}@clinicachang.test`,
          passwordHash: "scrypt$test$hash",
          fullName: "Dra. Helena Chang",
          isActive: true,
        },
        {
          id: secretaryUserId,
          email: `rx-sec-${runSuffix}@clinicachang.test`,
          passwordHash: "scrypt$test$hash",
          fullName: "Secretária Teste",
          isActive: true,
        },
      ]),
    );

    specialtyId = generateUuidV7();
    await scope.run((tx) =>
      tx.insert(specialties).values({
        id: specialtyId,
        code: `CG_RX_${runSuffix}`,
        namePt: "Clínica Geral Teste",
        recordDomain: "MEDICAL",
        defaultDurationMin: 30,
        isActive: true,
      }),
    );

    roomId = generateUuidV7();
    await scope.run((tx) =>
      tx.insert(rooms).values({
        id: roomId,
        code: `RX-${runSuffix.slice(0, 6)}`,
        namePt: "Consultório Teste",
        roomType: "GENERAL",
        isActive: true,
      }),
    );

    doctorProfId = generateUuidV7();
    await scope.run((tx) =>
      tx.insert(professionals).values({
        id: doctorProfId,
        userId: doctorUserId,
        councilType: "CRM",
        councilNumber: `88${runSuffix.slice(0, 5)}`,
        councilUf: "BA",
        cboCode: "225125",
        defaultRoomId: roomId,
        signatureTitlePt: "Médica — Clínica Geral",
        isActive: true,
      }),
    );

    doctorActor = {
      userId: doctorUserId,
      roles: ["DOCTOR"],
      activeRole: "DOCTOR",
      isActive: true,
      professionalId: doctorProfId,
      councilType: "CRM",
      councilNumber: `88${runSuffix.slice(0, 5)}`,
      councilActive: true,
    };
  });

  afterAll(async () => {
    await rm(tempDir, { recursive: true, force: true });
    await databases.end();
  });

  async function newPatientInConsultation(
    address: Partial<typeof FULL_ADDRESS> = {},
  ): Promise<{ patientId: string; encounterId: string }> {
    const patientId = generateUuidV7();
    await scope.run((tx) =>
      tx.insert(patients).values({
        ...address,
        id: patientId,
        fullName: "Paciente Receita Teste",
        birthDate: "1985-03-02",
        biologicalSex: "FEMALE",
        phone: "71999990002",
        createdBy: secretaryUserId,
      }),
    );
    const encounterId = generateUuidV7();
    await scope.run((tx) =>
      tx.insert(encounters).values({
        id: encounterId,
        patientId,
        professionalId: doctorProfId,
        specialtyId,
        roomId,
        queueNumber: `R-${generateUuidV7().slice(-4)}`,
        priorityLevel: "NORMAL",
        status: "IN_PROGRESS",
        checkedInBy: secretaryUserId,
      }),
    );
    return { patientId, encounterId };
  }

  async function recordAllergy(patientId: string, substance: string): Promise<void> {
    await createPatientAllergy(
      scope,
      doctorActor,
      patientId,
      { category: "MEDICATION", substance, severity: "SEVERE" },
      CLIENT_META,
    );
  }

  async function recordContinuousMedication(
    patientId: string,
    medicationName: string,
    stoppedAt?: string,
  ): Promise<void> {
    const medication = await createPatientMedication(
      scope,
      doctorActor,
      patientId,
      { medicationName },
      CLIENT_META,
    );
    if (stoppedAt !== undefined) {
      await updatePatientMedication(
        scope,
        doctorActor,
        patientId,
        { id: medication.id, stoppedAt },
        CLIENT_META,
      );
    }
  }

  function prescribe(
    target: { patientId: string; encounterId: string },
    medications: readonly string[],
    extra: Partial<CreateClinicalDocumentInput> = {},
  ): Promise<ClinicalDocument> {
    return createClinicalDocument(
      scope,
      doctorActor,
      {
        encounterId: target.encounterId,
        patientId: target.patientId,
        documentType: "PRESCRIPTION",
        items: medications.map((medication) => ({ medication, frequency: "8/8h" })),
        ...extra,
      },
      CLIENT_META,
      documentStore,
    );
  }

  function prescribeItems(
    target: { patientId: string; encounterId: string },
    items: CreateClinicalDocumentInput["items"],
    extra: Partial<CreateClinicalDocumentInput> = {},
  ): Promise<ClinicalDocument> {
    return createClinicalDocument(
      scope,
      doctorActor,
      {
        encounterId: target.encounterId,
        patientId: target.patientId,
        documentType: "PRESCRIPTION",
        items,
        ...extra,
      },
      CLIENT_META,
      documentStore,
    );
  }

  async function documentsOf(encounterId: string): Promise<readonly { id: string }[]> {
    return db
      .select({ id: clinicalDocuments.id })
      .from(clinicalDocuments)
      .where(eq(clinicalDocuments.encounterId, encounterId));
  }

  it("rejects amoxicillin for a penicillin-allergic patient with 422 and the current alerts, then issues it with an audited override", async () => {
    const target = await newPatientInConsultation();
    await recordAllergy(target.patientId, "Penicilina");

    const rejection = await issueRejection(prescribe(target, [AMOXICILLIN]));

    expect(rejection.statusCode).toBe(422);
    expect(rejection.code).toBe("PRESCRIPTION_SAFETY_ACK_REQUIRED");
    expect(rejection.userMessagePtBr).toBe(
      "Há alertas críticos de segurança nesta receita. Revise e justifique para emitir.",
    );
    expect(rejection.alerts.map(({ kind, severity }) => ({ kind, severity }))).toEqual([
      { kind: "ALLERGY_CROSS_REACTIVITY", severity: "CRITICAL" },
    ]);
    expect(await documentsOf(target.encounterId)).toHaveLength(0);

    const alertIds = rejection.alerts.map((alert) => alert.id);
    const created = await prescribe(target, [AMOXICILLIN], {
      safetyOverride: { acknowledgedAlertIds: alertIds, justification: JUSTIFICATION },
    });

    const [listed] = await listClinicalDocuments(
      scope,
      doctorActor,
      { encounterId: target.encounterId },
      CLIENT_META,
    );
    expect(listed?.id).toBe(created.id);
    expect(
      listed !== undefined && "payload" in listed ? listed.payload.safetyReview : null,
    ).toEqual({
      alerts: [{ id: alertIds[0], kind: "ALLERGY_CROSS_REACTIVITY", severity: "CRITICAL" }],
      override: { acknowledgedAlertIds: alertIds, justification: JUSTIFICATION },
    });

    const overrideAudits = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, created.id),
          eq(auditLogs.action, "PRESCRIPTION_SAFETY_OVERRIDDEN"),
        ),
      );
    expect(overrideAudits).toHaveLength(1);
    expect(overrideAudits[0]?.actorId).toBe(doctorActor.userId);
    expect(overrideAudits[0]?.patientId).toBe(target.patientId);
    // The position in the document's safetyReview.alerts: nothing derived from drug or allergy names.
    expect(overrideAudits[0]?.metadata).toEqual({
      alerts: [{ alertIndex: 0, kind: "ALLERGY_CROSS_REACTIVITY" }],
    });
  });

  it("rejects an override that does not cover an allergy recorded after it was written", async () => {
    const target = await newPatientInConsultation();
    await recordAllergy(target.patientId, "Penicilina");
    const staleIds = (await issueRejection(prescribe(target, [AMOXICILLIN]))).alerts.map(
      (alert) => alert.id,
    );

    await recordAllergy(target.patientId, "Amoxicilina");
    const rejection = await issueRejection(
      prescribe(target, [AMOXICILLIN], {
        safetyOverride: { acknowledgedAlertIds: staleIds, justification: JUSTIFICATION },
      }),
    );

    expect(rejection.alerts.map((alert) => alert.kind).sort()).toEqual([
      "ALLERGY_CROSS_REACTIVITY",
      "ALLERGY_DIRECT",
    ]);
    expect(await documentsOf(target.encounterId)).toHaveLength(0);
  });

  it("requires an override for a CRITICAL interaction with a continuous medication", async () => {
    const target = await newPatientInConsultation();
    await recordContinuousMedication(target.patientId, "Varfarina 5 mg");

    const rejection = await issueRejection(prescribe(target, ["Ibuprofeno 600 mg (comprimido)"]));

    expect(rejection.alerts.map(({ kind, severity }) => ({ kind, severity }))).toEqual([
      { kind: "DRUG_INTERACTION", severity: "CRITICAL" },
    ]);
  });

  it("checks interactions only against medications in use: stopped yesterday is ignored, stopping tomorrow is not", async () => {
    const stoppedYesterday = await newPatientInConsultation();
    await recordContinuousMedication(
      stoppedYesterday.patientId,
      "Varfarina 5 mg",
      isoDateShiftedFromToday(-1),
    );
    const stopsTomorrow = await newPatientInConsultation();
    await recordContinuousMedication(
      stopsTomorrow.patientId,
      "Varfarina 5 mg",
      isoDateShiftedFromToday(1),
    );

    await prescribe(stoppedYesterday, ["Ibuprofeno 600 mg (comprimido)"]);
    const rejection = await issueRejection(
      prescribe(stopsTomorrow, ["Ibuprofeno 600 mg (comprimido)"]),
    );

    expect(await documentsOf(stoppedYesterday.encounterId)).toHaveLength(1);
    expect(rejection.alerts.map((alert) => alert.kind)).toEqual(["DRUG_INTERACTION"]);
  });

  it("issues over a WARNING alone without an override or an override audit", async () => {
    const target = await newPatientInConsultation();
    await recordContinuousMedication(target.patientId, "Losartana Potássica 50 mg (comprimido)");

    const created = await prescribe(target, ["Espironolactona 25 mg (comprimido)"]);

    const overrideAudits = await db
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, created.id),
          eq(auditLogs.action, "PRESCRIPTION_SAFETY_OVERRIDDEN"),
        ),
      );
    expect(overrideAudits).toHaveLength(0);
  });

  it("rejects an override whose justification is shorter than 10 characters", async () => {
    const target = await newPatientInConsultation();
    await recordAllergy(target.patientId, "Penicilina");
    const alertIds = (await issueRejection(prescribe(target, [AMOXICILLIN]))).alerts.map(
      (alert) => alert.id,
    );

    await expect(
      prescribe(target, [AMOXICILLIN], {
        safetyOverride: { acknowledgedAlertIds: alertIds, justification: "ciente" },
      }),
    ).rejects.toBeInstanceOf(ZodError);
    expect(await documentsOf(target.encounterId)).toHaveLength(0);
  });

  it("raises an unverified alert for a pending patient-reported allergy and issues only with the override", async () => {
    const target = await newPatientInConsultation();
    const linkId = generateUuidV7();
    await scope.run((tx) =>
      tx.insert(patientOnboardingLinks).values({
        id: linkId,
        tokenHash: sha256(`rx-onboarding-${linkId}`),
        createdByUserId: secretaryUserId,
        expiresAt: new Date(Date.now() + 60_000),
        usedAt: new Date(),
        patientId: target.patientId,
      }),
    );
    await scope.run((tx) =>
      tx.insert(patientAllergyReports).values({
        patientId: target.patientId,
        source: "ONBOARDING",
        onboardingLinkId: linkId,
        reportedText: "Dipirona e pólen",
      }),
    );

    const rejection = await issueRejection(prescribe(target, ["Dipirona 500 mg (comprimido)"]));

    expect(
      rejection.alerts.map(({ kind, severity, titlePt }) => ({ kind, severity, titlePt })),
    ).toEqual([
      {
        kind: "ALLERGY_DIRECT",
        severity: "CRITICAL",
        titlePt:
          "Alergia direta registrada: Dipirona e pólen (relatada pelo paciente, não verificada)",
      },
    ]);
    expect(await documentsOf(target.encounterId)).toHaveLength(0);

    const created = await prescribe(target, ["Dipirona 500 mg (comprimido)"], {
      safetyOverride: {
        acknowledgedAlertIds: rejection.alerts.map((alert) => alert.id),
        justification: JUSTIFICATION,
      },
    });
    expect(await documentsOf(target.encounterId)).toEqual([{ id: created.id }]);
  });

  it("requires an override for amoxicillin written only in the body of a penicillin-allergic patient's prescription", async () => {
    const target = await newPatientInConsultation();
    await recordAllergy(target.patientId, "Penicilina");
    const rejection = await issueRejection(
      prescribeItems(target, [], {
        body: "Amoxicilina 500 mg, 1 cápsula de 8/8h por 7 dias",
        prescriptionCategory: "ANTIMICROBIAL",
      }),
    );

    expect(rejection.alerts.map(({ kind, severity }) => ({ kind, severity }))).toEqual([
      { kind: "ALLERGY_CROSS_REACTIVITY", severity: "CRITICAL" },
    ]);
    expect(await documentsOf(target.encounterId)).toHaveLength(0);
  });

  describe("Portaria SVS/MS nº 344/1998", () => {
    it.each([
      ["the body next to an item", { body: "Clonazepam 2 mg, 1 cp à noite" }, {}],
      ["an item's instructions", {}, { instructions: "Associar clonazepam 2 mg à noite" }],
    ])(
      "blocks a B1 drug written in %s, audits it and issues nothing",
      async (_where, extra, itemDetails) => {
        const target = await newPatientInConsultation(FULL_ADDRESS);

        const rejection = await legalRejection(
          prescribeItems(
            target,
            [{ medication: "Dipirona Sódica 500 mg (comprimido)", ...itemDetails }],
            extra,
          ),
        );

        expect(rejection.code).toBe("CONTROLLED_PRESCRIPTION_FORM_REQUIRED");
        expect(await documentsOf(target.encounterId)).toHaveLength(0);
        const blockedAudits = await db
          .select({ metadata: auditLogs.metadata })
          .from(auditLogs)
          .where(
            and(
              eq(auditLogs.patientId, target.patientId),
              eq(auditLogs.action, "CONTROLLED_PRESCRIPTION_BLOCKED"),
            ),
          );
        expect(blockedAudits).toEqual([
          {
            metadata: {
              encounterId: target.encounterId,
              blocked: [{ list: "B1", requiredForm: "NOTIFICACAO_RECEITA_B" }],
            },
          },
        ]);
      },
    );

    // The Receita de Controle Especial prints the issuing clinic's phone, set in Configurações.
    beforeAll(async () => {
      await db
        .update(clinics)
        .set({ phone: "(73) 3284-1234" })
        .where(eq(clinics.id, scope.clinicId));
    });

    it("issues sertraline as a Receituário de Controle Especial in 2 vias, stored once and served byte for byte", async () => {
      const target = await newPatientInConsultation(FULL_ADDRESS);

      const created = await prescribeItems(target, [SERTRALINE_ITEM]);

      const [listed] = await listClinicalDocuments(
        scope,
        doctorActor,
        { encounterId: target.encounterId },
        CLIENT_META,
      );
      const payload = listed !== undefined && "payload" in listed ? listed.payload : null;
      expect(payload?.prescriptionCategory).toBe("CONTROLLED_SPECIAL");
      expect(payload?.items).toEqual([
        {
          ...SERTRALINE_ITEM,
          controlled: {
            list: "C1",
            requiredForm: "RECEITA_CONTROLE_ESPECIAL",
            substanceDcb: "sertralina",
          },
        },
      ]);

      const pdf = await downloadClinicalDocumentPdf(
        scope,
        doctorActor,
        created.id,
        CLIENT_META,
        documentStore,
      );
      expect(pdf.fileKind).toBe("ISSUED_PDF");
      expect(pdf.sha256).toBe(created.pdfSha256);
      const text = await extractPdfRawStreamText(pdf.bytes);
      for (const expected of [
        "RECEITUÁRIO DE CONTROLE ESPECIAL",
        "1ª via - Retenção da Farmácia ou Drogaria",
        "2ª via - Orientação ao Paciente",
        "IDENTIFICAÇÃO DO EMITENTE",
        "IDENTIFICAÇÃO DO COMPRADOR",
        "IDENTIFICAÇÃO DO FORNECEDOR",
        "Validade: 30 (trinta) dias a partir da data de emissão.",
        "(73) 3284-1234",
        "Rua das Flores, nº 10",
        "Quantidade: 1 caixa (30 comprimidos), por extenso: uma caixa (trinta comprimidos)",
      ]) {
        expect(text).toContain(expected);
      }
    });

    it("blocks clonazepam with 422, audits CONTROLLED_PRESCRIPTION_BLOCKED and issues nothing", async () => {
      const target = await newPatientInConsultation(FULL_ADDRESS);

      const rejection = await legalRejection(
        prescribeItems(target, [
          {
            medication: "Clonazepam 0,5 mg (comprimido)",
            catalogId: "med-clonazepam-0-5",
            quantity: "30 comprimidos",
          },
        ]),
      );

      expect(rejection.statusCode).toBe(422);
      expect(rejection.code).toBe("CONTROLLED_PRESCRIPTION_FORM_REQUIRED");
      expect(rejection.userMessagePtBr).toBe(
        "Clonazepam 0,5 mg (comprimido) pertence à lista B1 da Portaria SVS/MS nº 344/1998 e exige Notificação de Receita B, em talonário numerado fornecido pela Vigilância Sanitária. O sistema não pode emitir esta receita. Preencha a notificação no talonário e registre o medicamento na lista de medicações do paciente.",
      );
      expect(await documentsOf(target.encounterId)).toHaveLength(0);

      const blockedAudits = await db
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.patientId, target.patientId),
            eq(auditLogs.action, "CONTROLLED_PRESCRIPTION_BLOCKED"),
          ),
        );
      expect(blockedAudits).toHaveLength(1);
      expect(blockedAudits[0]?.actorId).toBe(doctorActor.userId);
      expect(blockedAudits[0]?.metadata).toEqual({
        encounterId: target.encounterId,
        blocked: [{ list: "B1", requiredForm: "NOTIFICACAO_RECEITA_B" }],
      });
    });

    it("rejects an antimicrobial sent as SIMPLE and a controlled item mixed with another", async () => {
      const target = await newPatientInConsultation(FULL_ADDRESS);

      const mismatch = await legalRejection(
        prescribe(target, [AMOXICILLIN], { prescriptionCategory: "SIMPLE" }),
      );
      const mixed = await legalRejection(
        prescribeItems(target, [
          SERTRALINE_ITEM,
          { medication: "Dipirona Sódica 500 mg (comprimido)" },
        ]),
      );

      expect([mismatch.code, mixed.code]).toEqual([
        "PRESCRIPTION_CATEGORY_MISMATCH",
        "PRESCRIPTION_CATEGORY_MIXED",
      ]);
      expect(await documentsOf(target.encounterId)).toHaveLength(0);
    });

    it("rejects a Receita de Controle Especial for a patient without an address, saying what is missing", async () => {
      const target = await newPatientInConsultation();

      const rejection = await legalRejection(prescribeItems(target, [SERTRALINE_ITEM]));

      expect(rejection.code).toBe("CONTROLLED_PRESCRIPTION_INCOMPLETE");
      expect(rejection.userMessagePtBr).toBe(
        "A Receita de Controle Especial exige o endereço completo do paciente (logradouro, número, bairro, cidade e UF). Complete os dados para emitir.",
      );
    });
  });
});
