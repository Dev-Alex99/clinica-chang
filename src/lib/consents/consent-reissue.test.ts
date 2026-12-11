import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs, consentTerms, patients, professionals, users } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { reissueConsentTerm } from "./consent-reissue";
import { createConsentTerm, getPublicConsentByToken, listPatientConsents } from "./consent-service";
import { signPublicConsentByToken } from "./consent-signing";
import { getTcleTemplate } from "./tcle-templates";
import { grantTestChartAccess } from "@/test/chart-access";

const VALID_1X1_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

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

describe("TCLE blocked state and link reissue", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let doctorActor: AuthActor;
  let secretaryActor: AuthActor;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);
  const cpfSeed = (Number.parseInt(runSuffix.slice(-7), 16) % 700_000_000) + 130_000_000;
  let cpfCounter = 0;
  const nextCpf = (): string => {
    cpfCounter += 1;
    return buildValidCpf(cpfSeed + cpfCounter * 37);
  };

  const staffMeta: RequestClientMetadata = { ipAddress: "127.0.0.1", userAgent: "vitest-staff" };
  const tabletMeta: RequestClientMetadata = {
    ipAddress: "192.168.10.78",
    userAgent: "vitest-tablet",
  };

  async function insertAdultPatient(): Promise<string> {
    const id = generateUuidV7();
    await clinic.scope.run((tx) =>
      tx.insert(patients).values({
        id,
        cpf: nextCpf(),
        fullName: `Paciente Reemissão ${runSuffix} ${id.slice(-4)}`,
        birthDate: "1988-03-15",
        biologicalSex: "FEMALE",
        raceColor: "PARDA",
        phone: "73999112233",
        createdBy: secretaryActor.userId,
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

  async function blockTerm(token: string): Promise<void> {
    for (let attempt = 1; attempt <= 5; attempt += 1) {
      await expect(
        signPublicConsentByToken(
          token,
          {
            signerName: "Assinante Errado",
            signerRole: "PATIENT",
            signerCpf: nextCpf(),
            signatureDataUrl: VALID_1X1_PNG_DATA_URL,
            accepted: true,
          },
          tabletMeta,
          databases.app,
        ),
      ).rejects.toMatchObject({ statusCode: attempt < 5 ? 422 : 410 });
    }
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);

    // The fixtures are written as the app role inside the clinic's scope.
    await clinic.scope.run(async (db) => {
      const doctorUserId = generateUuidV7();
      const doctorProfId = generateUuidV7();
      const secretaryUserId = generateUuidV7();
      const dummyHash =
        "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

      await db.insert(users).values([
        {
          id: doctorUserId,
          email: `doc.reissue.${runSuffix}@clinicachang.local`,
          passwordHash: dummyHash,
          fullName: "Dra. Renata Chang",
        },
        {
          id: secretaryUserId,
          email: `sec.reissue.${runSuffix}@clinicachang.local`,
          passwordHash: dummyHash,
          fullName: "Secretária Reemissão",
        },
      ]);

      const crmNum = `9${runSuffix.slice(-8)}`;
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
      secretaryActor = {
        userId: secretaryUserId,
        roles: ["SECRETARY"],
        activeRole: "SECRETARY",
        isActive: true,
        professionalId: null,
        councilType: null,
        councilNumber: null,
        councilActive: false,
      };
    });
  });

  afterAll(async () => {
    await databases.end();
  });

  it("lists a term blocked by failed identity checks as BLOCKED", async () => {
    const patientId = await insertAdultPatient();
    const blocked = await issueTerm(patientId);
    const pending = await issueTerm(patientId);
    await blockTerm(blocked.token);

    const listed = await listPatientConsents(clinic.scope, doctorActor, { patientId }, staffMeta);

    expect(listed.find((consent) => consent.id === blocked.id)?.status).toBe("BLOCKED");
    expect(listed.find((consent) => consent.id === pending.id)?.status).toBe("PENDING");
  });

  it("reissues a blocked term as a new pending term and leaves the blocked one unchanged", async () => {
    const patientId = await insertAdultPatient();
    const blocked = await issueTerm(patientId);
    await blockTerm(blocked.token);
    const findBlocked = async () =>
      (await listPatientConsents(clinic.scope, doctorActor, { patientId }, staffMeta)).find(
        (consent) => consent.id === blocked.id,
      );
    const blockedBefore = await findBlocked();

    const reissued = await reissueConsentTerm(clinic.scope, doctorActor, blocked.id, staffMeta);

    const template = getTcleTemplate("ALERGOLOGIA_PRICK_TEST");
    expect(reissued.consent.id).not.toBe(blocked.id);
    expect(reissued.consent).toMatchObject({
      patientId,
      encounterId: null,
      templateKey: template.key,
      title: template.title,
      status: "PENDING",
      signerName: null,
      reissuedFromId: blocked.id,
      isSuperseded: false,
    });
    expect(reissued.path).toBe(`/termo/${reissued.token}`);

    const publicView = await getPublicConsentByToken(reissued.token, databases.app);
    expect(publicView).toMatchObject({ id: reissued.consent.id, bodyText: template.bodyText });

    // Only the derived flag changes: the stored blocked term stays as it was.
    expect(blockedBefore?.isSuperseded).toBe(false);
    expect(await findBlocked()).toEqual({ ...blockedBefore, isSuperseded: true });
    await expect(getPublicConsentByToken(blocked.token, databases.app)).rejects.toMatchObject({
      statusCode: 410,
      code: "CONSENT_TERM_BLOCKED",
    });
  });

  describe("offering a new link again (review N10)", () => {
    async function isSuperseded(
      patientId: string,
      consentId: string,
    ): Promise<boolean | undefined> {
      const listed = await listPatientConsents(clinic.scope, doctorActor, { patientId }, staffMeta);
      return listed.find((consent) => consent.id === consentId)?.isSuperseded;
    }

    it("offers it again once the reissued link expired unsigned, and the server accepts it", async () => {
      const patientId = await insertAdultPatient();
      const blocked = await issueTerm(patientId);
      await blockTerm(blocked.token);
      const reissued = await reissueConsentTerm(clinic.scope, doctorActor, blocked.id, staffMeta);
      expect(await isSuperseded(patientId, blocked.id)).toBe(true);

      // The reissued link's validity runs out without a signature.
      await databases.owner
        .update(consentTerms)
        .set({ expiresAt: new Date(Date.now() - 60_000) })
        .where(eq(consentTerms.id, reissued.consent.id));

      expect(await isSuperseded(patientId, blocked.id)).toBe(false);
      const again = await reissueConsentTerm(clinic.scope, doctorActor, blocked.id, staffMeta);
      expect(again.consent).toMatchObject({ status: "PENDING", reissuedFromId: blocked.id });
      expect(await isSuperseded(patientId, blocked.id)).toBe(true);
    });

    it("keeps it hidden once the reissued link was signed", async () => {
      const patientId = await insertAdultPatient();
      const blocked = await issueTerm(patientId);
      await blockTerm(blocked.token);
      const reissued = await reissueConsentTerm(clinic.scope, doctorActor, blocked.id, staffMeta);
      const [patient] = await clinic.scope.run((tx) =>
        tx
          .select({ fullName: patients.fullName, cpf: patients.cpf })
          .from(patients)
          .where(eq(patients.id, patientId)),
      );
      await signPublicConsentByToken(
        reissued.token,
        {
          signerName: patient?.fullName ?? "",
          signerRole: "PATIENT",
          signerCpf: patient?.cpf ?? "",
          signatureDataUrl: VALID_1X1_PNG_DATA_URL,
          accepted: true,
        },
        tabletMeta,
        databases.app,
      );

      expect(await isSuperseded(patientId, blocked.id)).toBe(true);
    });
  });

  it("audits the reissue with CONSENT_TERM_REISSUED pointing at the blocked term", async () => {
    const patientId = await insertAdultPatient();
    const blocked = await issueTerm(patientId);
    await blockTerm(blocked.token);

    const reissued = await reissueConsentTerm(clinic.scope, doctorActor, blocked.id, staffMeta);

    const audits = await databases.owner
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, reissued.consent.id),
          eq(auditLogs.action, "CONSENT_TERM_REISSUED"),
        ),
      );
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      actorId: doctorActor.userId,
      resourceType: "consent_term",
      patientId,
      metadata: expect.objectContaining({ previousConsentId: blocked.id }),
    });
  });

  it("issues a single new link when the same blocked term is reissued twice at once", async () => {
    const patientId = await insertAdultPatient();
    const blocked = await issueTerm(patientId);
    await blockTerm(blocked.token);

    const outcomes = await Promise.allSettled([
      reissueConsentTerm(clinic.scope, doctorActor, blocked.id, staffMeta),
      reissueConsentTerm(clinic.scope, doctorActor, blocked.id, staffMeta),
    ]);

    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    const refusal = outcomes.find((outcome) => outcome.status === "rejected");
    expect(refusal?.status === "rejected" ? refusal.reason : null).toMatchObject({
      statusCode: 409,
      code: "CONSENT_TERM_ALREADY_REISSUED",
      userMessagePtBr:
        "Já existe um novo link pendente para este termo. Use o link gerado ou aguarde a expiração.",
    });
    const listed = await listPatientConsents(clinic.scope, doctorActor, { patientId }, staffMeta);
    expect(listed.map((consent) => consent.status).sort()).toEqual(["BLOCKED", "PENDING"]);
  });

  it("refuses to reissue a term that is not blocked with 409", async () => {
    const patientId = await insertAdultPatient();
    const pending = await issueTerm(patientId);

    await expect(
      reissueConsentTerm(clinic.scope, doctorActor, pending.id, staffMeta),
    ).rejects.toMatchObject({
      statusCode: 409,
      code: "CONSENT_TERM_NOT_BLOCKED",
      userMessagePtBr:
        "Só é possível gerar um novo link para termos bloqueados por tentativas inválidas.",
    });
    const listed = await listPatientConsents(clinic.scope, doctorActor, { patientId }, staffMeta);
    expect(listed).toHaveLength(1);
  });

  it("denies a non-clinical actor with 403", async () => {
    const patientId = await insertAdultPatient();
    const blocked = await issueTerm(patientId);
    await blockTerm(blocked.token);

    await expect(
      reissueConsentTerm(clinic.scope, secretaryActor, blocked.id, staffMeta),
    ).rejects.toMatchObject({ statusCode: 403 });
    const listed = await listPatientConsents(clinic.scope, doctorActor, { patientId }, staffMeta);
    expect(listed).toHaveLength(1);
  });
});
