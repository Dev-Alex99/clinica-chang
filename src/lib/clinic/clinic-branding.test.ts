import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LEGACY_CLINIC_ID } from "@/db/clinic-id";
import { clinics } from "@/db/schema";
import { createTestClinic, legacyClinicScope, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { getClinicBranding } from "./clinic-branding";

describe("clinic branding printed on PDFs (clinica_chang_app)", () => {
  let databases: TestDatabases;
  let clinicA: TestClinic;
  let clinicB: TestClinic;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinicA = await createTestClinic(databases);
    clinicB = await createTestClinic(databases);
    await databases.owner
      .update(clinics)
      .set({
        displayName: "Clínica Beta",
        legalName: "Clínica Beta Serviços Médicos Ltda",
        cnpj: "11.222.333/0001-81",
        cnes: "7654321",
        addressStreet: "Avenida Sete de Setembro",
        addressNumber: "120",
        addressComplement: "Sala 4",
        addressNeighborhood: "Centro",
        addressCep: "40060000",
        addressUf: "BA",
        city: "Salvador",
        phone: "(71) 3333-0000",
        email: "contato@beta.example",
      })
      .where(eq(clinics.id, clinicB.clinicId));
    await databases.owner
      .update(clinics)
      // Like clinic nº 1 when its settings were copied: a typed address and no CNPJ.
      .set({
        displayName: "Clínica Alfa",
        cnpj: null,
        addressStreet: "Rua das Flores, 10 - Itabuna/BA",
        city: "Itabuna/BA",
      })
      .where(eq(clinics.id, clinicA.clinicId));
  });

  afterAll(async () => {
    await databases.end();
  });

  it("brands with the clinic of the scope, its address composed from the structured fields", async () => {
    const branding = await clinicB.scope.run((tx) => getClinicBranding(tx));

    expect(branding).toEqual({
      clinicId: clinicB.clinicId,
      name: "Clínica Beta",
      legalName: "Clínica Beta Serviços Médicos Ltda",
      cnpj: "11.222.333/0001-81",
      cnes: "7654321",
      address:
        "Avenida Sete de Setembro, nº 120 - Sala 4 - Bairro Centro - Salvador - BA - CEP 40060-000",
      city: "Salvador/BA",
      phone: "(71) 3333-0000",
      email: "contato@beta.example",
      verificationPrefix: expect.stringMatching(/^[A-Z]{2,4}$/),
      privacyNoticeLine: "Aviso de privacidade disponível na recepção da clínica.",
    });
  });

  it("prints a free-text address (copied from the old settings) as it was typed", async () => {
    const branding = await clinicA.scope.run((tx) => getClinicBranding(tx));

    expect(branding.name).toBe("Clínica Alfa");
    expect(branding.address).toBe("Rua das Flores, 10 - Itabuna/BA");
    expect(branding.city).toBe("Itabuna/BA");
    expect(branding.cnpj).toBe("");
    expect(branding).not.toHaveProperty("phone");
  });

  it("keeps clinic nº 1's own brand, with its CC verification prefix", async () => {
    const branding = await legacyClinicScope(databases.app).run((tx) => getClinicBranding(tx));

    expect(branding.clinicId).toBe(LEGACY_CLINIC_ID);
    expect(branding.verificationPrefix).toBe("CC");
  });
});
