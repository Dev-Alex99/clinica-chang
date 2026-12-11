import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs, consentTerms, patients, professionals, users } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { formatCpf } from "@/lib/validators/br";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { createConsentTerm, getPublicConsentByToken, listPatientConsents } from "./consent-service";
import { signPublicConsentByToken } from "./consent-signing";
import type { SignPublicConsentInput } from "./consent-signing";
import { getTcleTemplate } from "./tcle-templates";
import { grantTestChartAccess } from "@/test/chart-access";

const VALID_1X1_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const BLOCKED_MESSAGE =
  "Este termo foi bloqueado por tentativas inválidas. Solicite um novo link à clínica.";

function buildValidCpf(nineDigitSeed: number): string {
  const digits = String(nineDigitSeed)
    .padStart(9, "0")
    .slice(-9)
    .split("")
    .map((ch) => Number(ch));
  for (const weightStart of [10, 11]) {
    let sum = 0;
    for (let i = 0; i < digits.length; i += 1) {
      sum += (digits[i] ?? 0) * (weightStart - i);
    }
    const remainder = (sum * 10) % 11;
    digits.push(remainder === 10 ? 0 : remainder);
  }
  return digits.join("");
}

function isoBirthDateYearsAgo(years: number): string {
  const date = new Date();
  date.setUTCFullYear(date.getUTCFullYear() - years);
  date.setUTCMonth(0, 15);
  return date.toISOString().slice(0, 10);
}

describe("TCLE public signing: signer identity", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let doctorActor: AuthActor;
  let secretaryUserId: string;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);
  const cpfSeed = (Number.parseInt(runSuffix.slice(-7), 16) % 700_000_000) + 120_000_000;
  let cpfCounter = 0;
  const nextCpf = (): string => {
    cpfCounter += 1;
    return buildValidCpf(cpfSeed + cpfCounter * 31);
  };

  const staffMeta: RequestClientMetadata = { ipAddress: "127.0.0.1", userAgent: "vitest-staff" };
  const tabletMeta: RequestClientMetadata = {
    ipAddress: "192.168.10.77",
    userAgent: "vitest-tablet",
  };

  async function insertPatient(values: {
    readonly birthDate: string;
    readonly cpf: string | null;
    readonly guardianName?: string;
    readonly guardianCpf?: string | null;
  }): Promise<string> {
    const id = generateUuidV7();
    await clinic.scope.run((tx) =>
      tx.insert(patients).values({
        id,
        cpf: values.cpf,
        fullName: `Paciente TCLE ${runSuffix} ${id.slice(-4)}`,
        birthDate: values.birthDate,
        biologicalSex: "FEMALE",
        raceColor: "PARDA",
        phone: "73999112233",
        guardianName: values.guardianName ?? null,
        guardianCpf: values.guardianCpf ?? null,
        guardianRelationship: values.guardianName === undefined ? null : "MAE",
        createdBy: secretaryUserId,
      }),
    );
    await grantTestChartAccess(clinic.scope, doctorActor, id);
    return id;
  }

  async function issueTerm(patientId: string): Promise<{ id: string; token: string }> {
    const template = getTcleTemplate("ALERGOLOGIA_PRICK_TEST");
    const created = await createConsentTerm(
      clinic.scope,
      doctorActor,
      { patientId, templateKey: template.key, title: template.title, bodyText: template.bodyText },
      staffMeta,
    );
    return { id: created.consent.id, token: created.token };
  }

  function signInput(overrides: Partial<SignPublicConsentInput>): SignPublicConsentInput {
    return {
      signerName: "Assinante de Teste",
      signerRole: "PATIENT",
      signatureDataUrl: VALID_1X1_PNG_DATA_URL,
      accepted: true,
      ...overrides,
    };
  }

  async function failureAudits(consentId: string) {
    return databases.owner
      .select()
      .from(auditLogs)
      .where(
        and(eq(auditLogs.resourceId, consentId), eq(auditLogs.action, "CONSENT_TERM_SIGN_FAILED")),
      );
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);

    // The fixtures are written as the app role inside the clinic's scope.
    await clinic.scope.run(async (db) => {
      const doctorUserId = generateUuidV7();
      const doctorProfId = generateUuidV7();
      secretaryUserId = generateUuidV7();
      const dummyHash =
        "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

      await db.insert(users).values([
        {
          id: doctorUserId,
          email: `doc.signer.${runSuffix}@clinicachang.local`,
          passwordHash: dummyHash,
          fullName: "Dra. Renata Chang",
        },
        {
          id: secretaryUserId,
          email: `sec.signer.${runSuffix}@clinicachang.local`,
          passwordHash: dummyHash,
          fullName: "Secretária TCLE",
        },
      ]);

      const crmNum = `8${runSuffix.slice(-8)}`;
      await db.insert(professionals).values({
        id: doctorProfId,
        userId: doctorUserId,
        councilType: "CRM",
        councilNumber: crmNum,
        councilUf: "BA",
        cboCode: "225125",
        signatureTitlePt: "Médica Alergologista e Imunologista",
      });

      doctorActor = {
        userId: doctorUserId,
        roles: ["DOCTOR"],
        activeRole: "DOCTOR",
        isActive: true,
        professionalId: doctorProfId,
        councilType: "CRM",
        councilNumber: crmNum,
        councilActive: true,
      };
    });
  });

  afterAll(async () => {
    await databases.end();
  });

  it("rejects a minor signing as the patient with 422", async () => {
    const guardianCpf = nextCpf();
    const patientId = await insertPatient({
      birthDate: isoBirthDateYearsAgo(12),
      cpf: null,
      guardianName: "Ana Responsável",
      guardianCpf,
    });
    const term = await issueTerm(patientId);

    await expect(
      signPublicConsentByToken(
        term.token,
        signInput({ signerRole: "PATIENT", signerCpf: guardianCpf }),
        tabletMeta,
        databases.app,
      ),
    ).rejects.toMatchObject({
      statusCode: 422,
      userMessagePtBr: expect.stringContaining("responsável legal"),
    });
  });

  it("rejects LEGAL_GUARDIAN with 422 when the record has no guardian", async () => {
    const patientId = await insertPatient({ birthDate: isoBirthDateYearsAgo(40), cpf: nextCpf() });
    const term = await issueTerm(patientId);

    await expect(
      signPublicConsentByToken(
        term.token,
        signInput({ signerRole: "LEGAL_GUARDIAN", signerCpf: nextCpf() }),
        tabletMeta,
        databases.app,
      ),
    ).rejects.toMatchObject({
      statusCode: 422,
      userMessagePtBr: expect.stringContaining("Não há responsável legal registrado"),
    });
  });

  it("rejects a mismatching CPF with 422, counts the attempt and audits it without the CPF", async () => {
    const patientId = await insertPatient({ birthDate: isoBirthDateYearsAgo(35), cpf: nextCpf() });
    const term = await issueTerm(patientId);
    const wrongCpf = nextCpf();

    await expect(
      signPublicConsentByToken(
        term.token,
        signInput({ signerRole: "PATIENT", signerCpf: wrongCpf }),
        tabletMeta,
        databases.app,
      ),
    ).rejects.toMatchObject({
      statusCode: 422,
      code: "CONSENT_SIGNER_CPF_MISMATCH",
      userMessagePtBr:
        "O CPF informado não confere com o cadastro da clínica. Restam 4 tentativas.",
    });

    const [row] = await databases.owner
      .select()
      .from(consentTerms)
      .where(eq(consentTerms.id, term.id));
    expect(row?.failedSignAttempts).toBe(1);
    expect(row?.status).toBe("PENDING");

    const audits = await failureAudits(term.id);
    expect(audits).toHaveLength(1);
    expect(audits[0]?.actorRole).toBe("PATIENT_PUBLIC");
    expect(audits[0]?.metadata).toMatchObject({ reason: "CPF_MISMATCH", failedSignAttempts: 1 });
    const serializedMetadata = JSON.stringify(audits[0]?.metadata);
    expect(serializedMetadata).not.toContain(wrongCpf);
    expect(serializedMetadata).not.toContain(formatCpf(wrongCpf));
  });

  it("requires the CPF when the expected signer has one on file, without spending an attempt", async () => {
    const patientId = await insertPatient({ birthDate: isoBirthDateYearsAgo(35), cpf: nextCpf() });
    const term = await issueTerm(patientId);

    await expect(
      signPublicConsentByToken(
        term.token,
        signInput({ signerRole: "PATIENT" }),
        tabletMeta,
        databases.app,
      ),
    ).rejects.toMatchObject({
      statusCode: 422,
      code: "CONSENT_SIGNER_CPF_REQUIRED",
      userMessagePtBr: expect.stringContaining("Restam 5 tentativas."),
    });

    const [row] = await databases.owner
      .select()
      .from(consentTerms)
      .where(eq(consentTerms.id, term.id));
    expect(row?.failedSignAttempts).toBe(0);
    expect(await failureAudits(term.id)).toEqual([]);
  });

  it("blocks the term on the fifth failed attempt", async () => {
    const patientCpf = nextCpf();
    const patientId = await insertPatient({ birthDate: isoBirthDateYearsAgo(35), cpf: patientCpf });
    const term = await issueTerm(patientId);
    const wrongAttempt = () =>
      signPublicConsentByToken(
        term.token,
        signInput({ signerRole: "PATIENT", signerCpf: nextCpf() }),
        tabletMeta,
        databases.app,
      );

    for (let attempt = 1; attempt <= 4; attempt += 1) {
      await expect(wrongAttempt()).rejects.toMatchObject({ statusCode: 422 });
    }

    await expect(wrongAttempt()).rejects.toMatchObject({
      statusCode: 410,
      code: "CONSENT_TERM_BLOCKED",
      userMessagePtBr: BLOCKED_MESSAGE,
    });

    // Even the right CPF no longer signs, and the public page reports the block.
    await expect(
      signPublicConsentByToken(
        term.token,
        signInput({ signerRole: "PATIENT", signerCpf: patientCpf }),
        tabletMeta,
        databases.app,
      ),
    ).rejects.toMatchObject({ statusCode: 410, code: "CONSENT_TERM_BLOCKED" });
    await expect(getPublicConsentByToken(term.token, databases.app)).rejects.toMatchObject({
      statusCode: 410,
      code: "CONSENT_TERM_BLOCKED",
      userMessagePtBr: BLOCKED_MESSAGE,
    });

    const audits = await failureAudits(term.id);
    expect(audits).toHaveLength(5);
    expect(audits.map((audit) => audit.metadata)).toContainEqual(
      expect.objectContaining({ failedSignAttempts: 5, blocked: true }),
    );
  });

  it("signs with a verified identity when the guardian's CPF matches the record", async () => {
    const guardianCpf = nextCpf();
    const patientId = await insertPatient({
      birthDate: isoBirthDateYearsAgo(9),
      cpf: null,
      guardianName: "Ana Responsável",
      guardianCpf,
    });
    const term = await issueTerm(patientId);

    const signed = await signPublicConsentByToken(
      term.token,
      signInput({
        signerName: "Ana Responsável",
        signerRole: "LEGAL_GUARDIAN",
        signerCpf: formatCpf(guardianCpf),
      }),
      tabletMeta,
      databases.app,
    );

    expect(signed.status).toBe("SIGNED");
    expect(signed.signerIdentityVerified).toBe(true);

    const listed = await listPatientConsents(clinic.scope, doctorActor, { patientId }, staffMeta);
    expect(listed[0]).toMatchObject({
      id: term.id,
      status: "SIGNED",
      signerRole: "LEGAL_GUARDIAN",
      signerIdentityVerified: true,
    });
  });

  it("signs as unverified when the expected signer has no CPF on file", async () => {
    const patientId = await insertPatient({ birthDate: isoBirthDateYearsAgo(50), cpf: null });
    const term = await issueTerm(patientId);

    const signed = await signPublicConsentByToken(
      term.token,
      signInput({ signerRole: "PATIENT" }),
      tabletMeta,
      databases.app,
    );
    expect(signed.signerIdentityVerified).toBe(false);

    const listed = await listPatientConsents(clinic.scope, doctorActor, { patientId }, staffMeta);
    expect(listed[0]).toMatchObject({
      id: term.id,
      signerRole: "PATIENT",
      signerIdentityVerified: false,
    });

    // The new columns stay frozen by the signed-term immutability trigger.
    await expect(
      databases.owner
        .update(consentTerms)
        .set({ failedSignAttempts: 1 })
        .where(eq(consentTerms.id, term.id)),
    ).rejects.toThrow();
  });
});
