import { createHash, randomBytes } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { clinics, consentTerms, patientOnboardingLinks } from "@/db/schema";
import { locateTenantScope } from "@/db/tenant-scope";
import type { ClinicLocator } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";

function newTokenHash(): string {
  return createHash("sha256").update(randomBytes(32)).digest("hex");
}

/**
 * Pre-cadastro and TCLE routes find their clinic from the token through SECURITY DEFINER
 * locators (spec 02, D10): the app role cannot read another clinic's rows, so the locator answers
 * only with the clinic id, and only for an active clinic.
 */
describe("public token locators", () => {
  let databases: TestDatabases;
  let clinicA: TestClinic;
  let clinicB: TestClinic;
  let suspended: TestClinic;

  async function onboardingLinkIn(clinic: TestClinic): Promise<string> {
    const tokenHash = newTokenHash();
    const createdByUserId = await clinic.fixtures.user();
    await clinic.scope.run((tx) =>
      tx.insert(patientOnboardingLinks).values({
        id: generateUuidV7(),
        tokenHash,
        createdByUserId,
        expiresAt: new Date(Date.now() + 60 * 60_000),
      }),
    );
    return tokenHash;
  }

  async function consentTermIn(clinic: TestClinic): Promise<string> {
    const tokenHash = newTokenHash();
    const doctor = await clinic.fixtures.professional();
    const patientId = await clinic.fixtures.patient();
    await clinic.scope.run((tx) =>
      tx.insert(consentTerms).values({
        id: generateUuidV7(),
        patientId,
        professionalId: doctor.professionalId,
        templateKey: "TCLE_GERAL",
        title: "Termo de Teste",
        bodyText: "Texto do termo de consentimento de teste.",
        tokenHash,
        expiresAt: new Date(Date.now() + 60 * 60_000),
      }),
    );
    return tokenHash;
  }

  const fixtureOf: Record<Exclude<ClinicLocator, "tvDeviceToken">, (clinic: TestClinic) => Promise<string>> = {
    onboardingToken: onboardingLinkIn,
    consentToken: consentTermIn,
  };

  beforeAll(async () => {
    databases = openTestDatabases();
    clinicA = await createTestClinic(databases);
    clinicB = await createTestClinic(databases);
    suspended = await createTestClinic(databases);
  });

  afterAll(async () => {
    await databases.end();
  });

  for (const locator of ["onboardingToken", "consentToken"] as const) {
    describe(locator, () => {
      it("opens the scope of the clinic that issued the token, never another one", async () => {
        const hashOfA = await fixtureOf[locator](clinicA);
        const hashOfB = await fixtureOf[locator](clinicB);

        expect((await locateTenantScope(locator, hashOfA, databases.app))?.clinicId).toBe(clinicA.clinicId);
        expect((await locateTenantScope(locator, hashOfB, databases.app))?.clinicId).toBe(clinicB.clinicId);
      });

      it("finds nothing for an unknown token or a token of a suspended clinic", async () => {
        const hashOfSuspended = await fixtureOf[locator](suspended);
        await databases.owner.update(clinics).set({ status: "SUSPENDED" }).where(eq(clinics.id, suspended.clinicId));

        expect(await locateTenantScope(locator, newTokenHash(), databases.app)).toBeNull();
        expect(await locateTenantScope(locator, hashOfSuspended, databases.app)).toBeNull();

        await databases.owner.update(clinics).set({ status: "ACTIVE" }).where(eq(clinics.id, suspended.clinicId));
      });
    });
  }

  it("exposes only the clinic id to the app role", async () => {
    const onboardingHash = await onboardingLinkIn(clinicA);
    const consentHash = await consentTermIn(clinicA);

    const onboarding = await databases.app.execute(
      sql`SELECT * FROM locate_clinic_by_onboarding_token(${onboardingHash})`,
    );
    const consent = await databases.app.execute(sql`SELECT * FROM locate_clinic_by_consent_token(${consentHash})`);

    for (const result of [onboarding, consent]) {
      expect(result.fields.map((field) => field.name)).toHaveLength(1);
      expect(result.rows).toEqual([{ [result.fields[0]?.name ?? ""]: clinicA.clinicId }]);
    }
  });
});
