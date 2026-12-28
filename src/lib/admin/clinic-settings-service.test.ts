import { and, desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs } from "@/db/schema";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor, Role } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { getClinicBranding } from "@/lib/clinic/clinic-branding";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import {
  ClinicSettingsConflictError,
  getClinicSettings,
  updateClinicSettings,
} from "./clinic-settings-service";
import type { UpdateClinicSettingsInput } from "./clinic-settings-service";

const clientMeta: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-clinic-settings-service",
};

function actorOf(userId: string, role: Role): AuthActor {
  return {
    userId,
    roles: [role],
    isActive: true,
    professionalId: null,
    councilType: null,
    councilNumber: null,
  };
}

function settingsInput(
  overrides: Partial<UpdateClinicSettingsInput> = {},
): UpdateClinicSettingsInput {
  return {
    displayName: "Clínica Alfa",
    legalName: "Clínica Alfa Serviços Médicos Ltda",
    cnpj: "51.534.778/0001-11",
    cnes: "1234567",
    addressStreet: "Rua Roque Reinaldo",
    addressNumber: "11",
    addressComplement: null,
    addressNeighborhood: "Ruy Falcão",
    addressCep: "45890-000",
    addressUf: "ba",
    city: "Pau Brasil",
    phone: "(73) 99999-1234",
    email: "contato@alfa.example",
    verificationPrefix: "alf",
    ...overrides,
  };
}

describe("clinic settings: each clinic edits only its own legal and contact data (clinica_chang_app)", () => {
  let databases: TestDatabases;
  let clinicA: TestClinic;
  let clinicB: TestClinic;
  let adminA: AuthActor;
  let secretaryA: AuthActor;
  let doctorA: AuthActor;
  let adminB: AuthActor;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinicA = await createTestClinic(databases);
    clinicB = await createTestClinic(databases);
    adminA = actorOf(await clinicA.fixtures.user({ roles: ["ADMIN"] }), "ADMIN");
    secretaryA = actorOf(await clinicA.fixtures.user({ roles: ["SECRETARY"] }), "SECRETARY");
    doctorA = actorOf(await clinicA.fixtures.user({ roles: ["DOCTOR"] }), "DOCTOR");
    adminB = actorOf(await clinicB.fixtures.user({ roles: ["ADMIN"] }), "ADMIN");
  });

  afterAll(async () => {
    await databases.end();
  });

  it("saves the clinic's data for the PDFs of that clinic only", async () => {
    const before = await getClinicSettings(clinicB.scope, adminB);
    const prefix = (await getClinicSettings(clinicA.scope, adminA)).verificationPrefix;

    const saved = await updateClinicSettings(
      clinicA.scope,
      adminA,
      settingsInput({ verificationPrefix: prefix.toLowerCase() }),
      clientMeta,
    );

    expect(saved).toMatchObject({
      clinicId: clinicA.clinicId,
      displayName: "Clínica Alfa",
      addressCep: "45890000",
      addressUf: "BA",
      verificationPrefix: prefix,
    });
    const branding = await clinicA.scope.run((tx) => getClinicBranding(tx));
    expect(branding.address).toBe(
      "Rua Roque Reinaldo, nº 11 - Bairro Ruy Falcão - Pau Brasil - BA - CEP 45890-000",
    );
    expect(branding.cnpj).toBe("51.534.778/0001-11");
    expect(await getClinicSettings(clinicB.scope, adminB)).toEqual(before);

    const audited = await clinicA.scope.run((tx) =>
      tx
        .select({ id: auditLogs.id })
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.actorId, adminA.userId),
            eq(auditLogs.action, "CLINIC_SETTINGS_UPDATED"),
          ),
        ),
    );
    expect(audited).toHaveLength(1);
  });

  it("clears the optional fields that are sent empty", async () => {
    const saved = await updateClinicSettings(
      clinicA.scope,
      adminA,
      settingsInput({
        verificationPrefix: (await getClinicSettings(clinicA.scope, adminA)).verificationPrefix,
        phone: "",
        email: null,
        cnes: null,
      }),
      clientMeta,
    );

    expect(saved.phone).toBeNull();
    expect(saved.email).toBeNull();
    expect(saved.cnes).toBeNull();
  });

  it("stores a valid CNPJ typed as digits with its mask and refuses an invalid CNPJ or CNES", async () => {
    const verificationPrefix = (await getClinicSettings(clinicA.scope, adminA)).verificationPrefix;

    const saved = await updateClinicSettings(
      clinicA.scope,
      adminA,
      settingsInput({ verificationPrefix, cnpj: " 51534778000111 ", cnes: "7654321" }),
      clientMeta,
    );
    expect(saved.cnpj).toBe("51.534.778/0001-11");
    expect(saved.cnes).toBe("7654321");

    await expect(
      updateClinicSettings(
        clinicA.scope,
        adminA,
        settingsInput({ verificationPrefix, cnpj: "11.111.111/1111-11" }),
        clientMeta,
      ),
    ).rejects.toThrow("CNPJ inválido.");
    await expect(
      updateClinicSettings(
        clinicA.scope,
        adminA,
        settingsInput({ verificationPrefix, cnes: "CNES-123" }),
        clientMeta,
      ),
    ).rejects.toThrow("O CNES deve ter 7 dígitos.");
    expect((await getClinicSettings(clinicA.scope, adminA)).cnpj).toBe("51.534.778/0001-11");
  });

  it("saves the encarregado (DPO) named in the privacy notice, and clears it when sent empty", async () => {
    const verificationPrefix = (await getClinicSettings(clinicA.scope, adminA)).verificationPrefix;

    const saved = await updateClinicSettings(
      clinicA.scope,
      adminA,
      settingsInput({
        verificationPrefix,
        dpoName: "  Ana Encarregada ",
        dpoEmail: "dpo@alfa.example",
        dpoPhone: "(73) 98888-0000",
      }),
      clientMeta,
    );
    expect(saved).toMatchObject({
      dpoName: "Ana Encarregada",
      dpoEmail: "dpo@alfa.example",
      dpoPhone: "(73) 98888-0000",
    });

    await expect(
      updateClinicSettings(
        clinicA.scope,
        adminA,
        settingsInput({ verificationPrefix, dpoEmail: "não é e-mail" }),
        clientMeta,
      ),
    ).rejects.toThrow("Informe um e-mail válido.");

    const cleared = await updateClinicSettings(
      clinicA.scope,
      adminA,
      settingsInput({ verificationPrefix, dpoName: "", dpoEmail: "", dpoPhone: "" }),
      clientMeta,
    );
    expect(cleared).toMatchObject({ dpoName: null, dpoEmail: null, dpoPhone: null });
  });

  it("refuses a verification prefix another clinic already prints", async () => {
    const prefixOfB = (await getClinicSettings(clinicB.scope, adminB)).verificationPrefix;

    await expect(
      updateClinicSettings(
        clinicA.scope,
        adminA,
        settingsInput({ verificationPrefix: prefixOfB }),
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(ClinicSettingsConflictError);
    expect((await getClinicSettings(clinicB.scope, adminB)).verificationPrefix).toBe(prefixOfB);
  });

  it("turns reception pre-triage off and on, enabled by default, keeping it when the form omits it", async () => {
    const prefix = (await getClinicSettings(clinicA.scope, adminA)).verificationPrefix;
    expect((await getClinicSettings(clinicA.scope, adminA)).receptionPreTriageEnabled).toBe(true);

    const disabled = await updateClinicSettings(
      clinicA.scope,
      adminA,
      settingsInput({ verificationPrefix: prefix, receptionPreTriageEnabled: false }),
      clientMeta,
    );
    expect(disabled.receptionPreTriageEnabled).toBe(false);
    const kept = await updateClinicSettings(
      clinicA.scope,
      adminA,
      settingsInput({ verificationPrefix: prefix }),
      clientMeta,
    );
    expect(kept.receptionPreTriageEnabled).toBe(false);
    expect((await getClinicSettings(clinicB.scope, adminB)).receptionPreTriageEnabled).toBe(true);

    const enabled = await updateClinicSettings(
      clinicA.scope,
      adminA,
      settingsInput({ verificationPrefix: prefix, receptionPreTriageEnabled: true }),
      clientMeta,
    );
    expect(enabled.receptionPreTriageEnabled).toBe(true);
  });

  it("toggles per-clinic LGPD flags (default false), isolates clinics, and audits changes without PII", async () => {
    const prefix = (await getClinicSettings(clinicA.scope, adminA)).verificationPrefix;
    const initialA = await getClinicSettings(clinicA.scope, adminA);
    expect(initialA.tvShowFullNamesEnabled).toBe(false);
    expect(initialA.voiceDictationEnabled).toBe(false);

    const enabled = await updateClinicSettings(
      clinicA.scope,
      adminA,
      settingsInput({
        verificationPrefix: prefix,
        tvShowFullNamesEnabled: true,
        voiceDictationEnabled: true,
      }),
      clientMeta,
    );
    expect(enabled.tvShowFullNamesEnabled).toBe(true);
    expect(enabled.voiceDictationEnabled).toBe(true);

    // Omitting both flags keeps the saved values on clinic A and leaves clinic B untouched.
    const kept = await updateClinicSettings(
      clinicA.scope,
      adminA,
      settingsInput({ verificationPrefix: prefix }),
      clientMeta,
    );
    expect(kept.tvShowFullNamesEnabled).toBe(true);
    expect(kept.voiceDictationEnabled).toBe(true);

    const settingsB = await getClinicSettings(clinicB.scope, adminB);
    expect(settingsB.tvShowFullNamesEnabled).toBe(false);
    expect(settingsB.voiceDictationEnabled).toBe(false);

    const disabled = await updateClinicSettings(
      clinicA.scope,
      adminA,
      settingsInput({
        verificationPrefix: prefix,
        tvShowFullNamesEnabled: false,
        voiceDictationEnabled: false,
      }),
      clientMeta,
    );
    expect(disabled.tvShowFullNamesEnabled).toBe(false);
    expect(disabled.voiceDictationEnabled).toBe(false);

    const auditRows = await clinicA.scope.run((tx) =>
      tx
        .select({ metadata: auditLogs.metadata })
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.actorId, adminA.userId),
            eq(auditLogs.action, "CLINIC_SETTINGS_UPDATED"),
          ),
        )
        .orderBy(desc(auditLogs.createdAt), desc(auditLogs.id))
        .limit(3),
    );
    const [disableAudit, keepAudit, enableAudit] = auditRows;
    expect(enableAudit?.metadata).toMatchObject({
      updatedFields: expect.arrayContaining(["tvShowFullNamesEnabled", "voiceDictationEnabled"]),
      privacyFlags: { tvShowFullNamesEnabled: true, voiceDictationEnabled: true },
      privacyFlagChanges: {
        tvShowFullNamesEnabled: { from: false, to: true },
        voiceDictationEnabled: { from: false, to: true },
      },
    });
    expect(keepAudit?.metadata).toMatchObject({
      privacyFlags: { tvShowFullNamesEnabled: true, voiceDictationEnabled: true },
    });
    expect(keepAudit?.metadata).not.toHaveProperty("privacyFlagChanges");
    expect(disableAudit?.metadata).toMatchObject({
      privacyFlags: { tvShowFullNamesEnabled: false, voiceDictationEnabled: false },
      privacyFlagChanges: {
        tvShowFullNamesEnabled: { from: true, to: false },
        voiceDictationEnabled: { from: true, to: false },
      },
    });
  });

  it("lets the reception read but not edit, and keeps doctors out", async () => {
    expect((await getClinicSettings(clinicA.scope, secretaryA)).clinicId).toBe(clinicA.clinicId);
    await expect(getClinicSettings(clinicA.scope, doctorA)).rejects.toBeInstanceOf(
      AuthorizationError,
    );

    await expect(
      updateClinicSettings(
        clinicA.scope,
        secretaryA,
        settingsInput({ verificationPrefix: "ZZ" }),
        clientMeta,
      ),
    ).rejects.toSatisfy(
      (error: unknown) => error instanceof AuthorizationError && error.statusCode === 403,
    );

    const denied = await clinicA.scope.run((tx) =>
      tx
        .select({ id: auditLogs.id })
        .from(auditLogs)
        .where(
          and(eq(auditLogs.actorId, secretaryA.userId), eq(auditLogs.action, "ACCESS_DENIED")),
        ),
    );
    expect(denied).toHaveLength(1);
  });
});
