import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs, clinics, consentTerms, patients } from "@/db/schema";
import type { TenantScope } from "@/db/tenant-scope";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { reissueConsentTerm } from "./consent-reissue";
import {
  ConsentTermNotFoundError,
  createConsentTerm,
  getPublicConsentByToken,
  listPatientConsents,
  renderConsentTermPdf,
} from "./consent-service";
import type { CreatedConsentTermResult } from "./consent-service";
import { signPublicConsentByToken } from "./consent-signing";
import { getTcleTemplate } from "./tcle-templates";
import { grantTestChartAccess } from "@/test/chart-access";

const VALID_1X1_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const staffMeta: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-consent-tenancy",
};
const tabletMeta: RequestClientMetadata = {
  ipAddress: "192.168.10.43",
  userAgent: "vitest-consent-tablet",
};

interface ClinicWithDoctor {
  readonly clinic: TestClinic;
  readonly doctor: AuthActor;
  readonly patientId: string;
  readonly patientCpf: string;
}

async function clinicWithDoctor(databases: TestDatabases): Promise<ClinicWithDoctor> {
  const clinic = await createTestClinic(databases);
  const { userId, professionalId } = await clinic.fixtures.professional({ councilType: "CRM" });
  const patientId = await clinic.fixtures.patient();
  const patientCpf = await clinic.scope.run(async (tx) => {
    const [row] = await tx
      .select({ cpf: patients.cpf })
      .from(patients)
      .where(eq(patients.id, patientId));
    return row?.cpf ?? null;
  });
  if (patientCpf === null) {
    throw new Error("patient fixture without CPF");
  }
  const doctor: AuthActor = {
    userId,
    roles: ["DOCTOR"],
    activeRole: "DOCTOR",
    isActive: true,
    professionalId,
    councilType: "CRM",
    councilNumber: "TESTE-123",
    councilActive: true,
  };
  await grantTestChartAccess(clinic.scope, doctor, patientId);
  return { clinic, patientId, patientCpf, doctor };
}

function issueTerm({
  clinic,
  doctor,
  patientId,
}: ClinicWithDoctor): Promise<CreatedConsentTermResult> {
  const template = getTcleTemplate("CLINICA_GERAL_PROCEDIMENTO");
  return createConsentTerm(
    clinic.scope,
    doctor,
    { patientId, templateKey: template.key, title: template.title, bodyText: template.bodyText },
    staffMeta,
  );
}

function consentAudits(scope: TenantScope, consentId: string) {
  return scope.run((tx) =>
    tx
      .select({ action: auditLogs.action })
      .from(auditLogs)
      .where(and(eq(auditLogs.resourceId, consentId), eq(auditLogs.resourceType, "consent_term"))),
  );
}

/** A TCLE belongs to the clinic that issued it; its public link finds that clinic by itself. */
describe("TCLE across clinics", () => {
  let databases: TestDatabases;
  let a: ClinicWithDoctor;
  let b: ClinicWithDoctor;

  beforeAll(async () => {
    databases = openTestDatabases();
    a = await clinicWithDoctor(databases);
    b = await clinicWithDoctor(databases);
  });

  afterAll(async () => {
    await databases.end();
  });

  it("signs a TCLE of clinic A through its public link and keeps the signed term and its audit in A", async () => {
    const created = await issueTerm(a);

    const publicMeta = await getPublicConsentByToken(created.token, databases.app);
    expect(publicMeta.id).toBe(created.consent.id);

    const signed = await signPublicConsentByToken(
      created.token,
      {
        signerName: "Paciente de Teste",
        signerRole: "PATIENT",
        signerCpf: a.patientCpf,
        signatureDataUrl: VALID_1X1_PNG_DATA_URL,
        accepted: true,
      },
      tabletMeta,
      databases.app,
    );
    expect(signed.status).toBe("SIGNED");

    const [stored] = await a.clinic.scope.run((tx) =>
      tx
        .select({ status: consentTerms.status })
        .from(consentTerms)
        .where(eq(consentTerms.id, created.consent.id)),
    );
    expect(stored?.status).toBe("SIGNED");
    expect(
      (await consentAudits(a.clinic.scope, created.consent.id)).map((row) => row.action).sort(),
    ).toEqual(["CONSENT_TERM_CREATED", "CONSENT_TERM_SIGNED"]);
    expect(await consentAudits(b.clinic.scope, created.consent.id)).toEqual([]);
  });

  it("does not let clinic B list, export or reissue clinic A's terms", async () => {
    const created = await issueTerm(a);

    await expect(
      listPatientConsents(b.clinic.scope, b.doctor, { patientId: a.patientId }, staffMeta),
    ).rejects.toBeInstanceOf(ConsentTermNotFoundError);
    await expect(
      renderConsentTermPdf(b.clinic.scope, b.doctor, created.consent.id, staffMeta),
    ).rejects.toBeInstanceOf(ConsentTermNotFoundError);
    await expect(
      reissueConsentTerm(b.clinic.scope, b.doctor, created.consent.id, staffMeta),
    ).rejects.toBeInstanceOf(ConsentTermNotFoundError);

    const template = getTcleTemplate("CLINICA_GERAL_PROCEDIMENTO");
    await expect(
      createConsentTerm(
        b.clinic.scope,
        b.doctor,
        {
          patientId: a.patientId,
          templateKey: template.key,
          title: template.title,
          bodyText: template.bodyText,
        },
        staffMeta,
      ),
    ).rejects.toBeInstanceOf(ConsentTermNotFoundError);
  });

  it("answers a TCLE link of a suspended clinic with the same 404 as an unknown link", async () => {
    const suspended = await clinicWithDoctor(databases);
    const created = await issueTerm(suspended);
    await databases.owner
      .update(clinics)
      .set({ status: "SUSPENDED" })
      .where(eq(clinics.id, suspended.clinic.clinicId));

    const viewError = await getPublicConsentByToken(created.token, databases.app).catch(
      (error: unknown) => error,
    );
    const signError = await signPublicConsentByToken(
      created.token,
      {
        signerName: "Paciente de Teste",
        signerRole: "PATIENT",
        signerCpf: suspended.patientCpf,
        signatureDataUrl: VALID_1X1_PNG_DATA_URL,
        accepted: true,
      },
      tabletMeta,
      databases.app,
    ).catch((error: unknown) => error);

    for (const error of [viewError, signError]) {
      expect(error).toBeInstanceOf(ConsentTermNotFoundError);
      expect(error).toMatchObject({ statusCode: 404, code: "CONSENT_TERM_NOT_FOUND" });
    }
    const [stored] = await suspended.clinic.scope.run((tx) =>
      tx
        .select({ status: consentTerms.status })
        .from(consentTerms)
        .where(eq(consentTerms.id, created.consent.id)),
    );
    expect(stored?.status).toBe("PENDING");
  });
});
