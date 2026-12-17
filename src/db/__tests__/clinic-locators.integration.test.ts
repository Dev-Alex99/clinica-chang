import { createHash, randomBytes } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  clinicalDocuments,
  clinicInvitations,
  clinics,
  consentTerms,
  documentShareLinks,
  patientOnboardingLinks,
  tvDisplayDevices,
} from "@/db/schema";
import { CLINIC_LOCATORS, locateTenantScope } from "@/db/tenant-scope";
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

  /** An issued document of the clinic; returns its printed verification code. */
  async function documentIn(clinic: TestClinic): Promise<{ id: string; verificationCode: string }> {
    const graph = await clinic.fixtures.encounterGraph();
    const document = {
      id: generateUuidV7(),
      verificationCode: `TS-${newTokenHash().slice(0, 14).toUpperCase()}`,
    };
    await clinic.scope.run((tx) =>
      tx.insert(clinicalDocuments).values({
        ...document,
        encounterId: graph.encounterId,
        patientId: graph.patientId,
        professionalId: graph.professionalId,
        documentType: "MEDICAL_CERTIFICATE",
        payload: { schemaVersion: 1, body: "Atestado de teste", releasedForReception: false },
      }),
    );
    return document;
  }

  async function shareLinkIn(clinic: TestClinic): Promise<string> {
    const tokenHash = newTokenHash();
    const { id: documentId } = await documentIn(clinic);
    const createdByUserId = await clinic.fixtures.user();
    await clinic.scope.run((tx) =>
      tx.insert(documentShareLinks).values({
        documentId,
        tokenHash,
        createdByUserId,
        expiresAt: new Date(Date.now() + 60 * 60_000),
      }),
    );
    return tokenHash;
  }

  /** A TV paired to the clinic; returns the hash of its device cookie. */
  async function pairedTvIn(clinic: TestClinic): Promise<string> {
    const deviceTokenHash = newTokenHash();
    await clinic.scope.run((tx) =>
      tx.insert(tvDisplayDevices).values({
        deviceTokenHash,
        status: "PAIRED",
        pairingExpiresAt: new Date(),
        pairedAt: new Date(),
      }),
    );
    return deviceTokenHash;
  }

  /** A pending invitation to join the clinic; returns the hash of its code. */
  async function invitationIn(clinic: TestClinic): Promise<string> {
    const codeHash = newTokenHash();
    const invitedBy = await clinic.fixtures.user({ roles: ["ADMIN"] });
    await clinic.scope.run((tx) =>
      tx.insert(clinicInvitations).values({
        email: `convite.${randomBytes(5).toString("hex")}@clinicachang.local`,
        codeHash,
        membership: { schemaVersion: 1, roles: ["SECRETARY"], professional: null },
        invitedBy,
        expiresAt: new Date(Date.now() + 60 * 60_000),
      }),
    );
    return codeHash;
  }

  /** The clinic's public slug, the key of its privacy notice page. */
  async function slugOf(clinic: TestClinic): Promise<string> {
    const [row] = await databases.owner
      .select({ slug: clinics.slug })
      .from(clinics)
      .where(eq(clinics.id, clinic.clinicId));
    if (row === undefined) throw new Error("test clinic not found");
    return row.slug;
  }

  const fixtureOf: Record<ClinicLocator, (clinic: TestClinic) => Promise<string>> = {
    onboardingToken: onboardingLinkIn,
    consentToken: consentTermIn,
    shareToken: shareLinkIn,
    verificationCode: async (clinic) => (await documentIn(clinic)).verificationCode,
    tvDeviceToken: pairedTvIn,
    invitationCode: invitationIn,
    clinicSlug: slugOf,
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

  const locators = Object.keys(CLINIC_LOCATORS).filter(
    (name): name is ClinicLocator => name in fixtureOf,
  );

  it("covers every locator function", () => {
    expect(locators).toEqual(Object.keys(CLINIC_LOCATORS));
  });

  for (const locator of locators) {
    describe(locator, () => {
      it("opens the scope of the clinic that issued the token, never another one", async () => {
        const hashOfA = await fixtureOf[locator](clinicA);
        const hashOfB = await fixtureOf[locator](clinicB);

        expect((await locateTenantScope(locator, hashOfA, databases.app))?.clinicId).toBe(
          clinicA.clinicId,
        );
        expect((await locateTenantScope(locator, hashOfB, databases.app))?.clinicId).toBe(
          clinicB.clinicId,
        );
      });

      it("finds nothing for a wrong token while other tokens exist, nor for a suspended clinic's token", async () => {
        // A parameter shadowed by a column would match every row; real rows must exist to catch it.
        await fixtureOf[locator](clinicA);

        const hashOfSuspended = await fixtureOf[locator](suspended);
        await databases.owner
          .update(clinics)
          .set({ status: "SUSPENDED" })
          .where(eq(clinics.id, suspended.clinicId));

        expect(await locateTenantScope(locator, newTokenHash(), databases.app)).toBeNull();
        expect(await locateTenantScope(locator, hashOfSuspended, databases.app)).toBeNull();

        await databases.owner
          .update(clinics)
          .set({ status: "ACTIVE" })
          .where(eq(clinics.id, suspended.clinicId));
      });
    });
  }

  it("exposes only the clinic id to the app role", async () => {
    const onboardingHash = await onboardingLinkIn(clinicA);
    const consentHash = await consentTermIn(clinicA);

    const onboarding = await databases.app.execute(
      sql`SELECT * FROM locate_clinic_by_onboarding_token(${onboardingHash})`,
    );
    const consent = await databases.app.execute(
      sql`SELECT * FROM locate_clinic_by_consent_token(${consentHash})`,
    );
    const share = await databases.app.execute(
      sql`SELECT * FROM locate_clinic_by_share_token(${await shareLinkIn(clinicA)})`,
    );
    const verification = await databases.app.execute(
      sql`SELECT * FROM locate_clinic_by_verification_code(${(await documentIn(clinicA)).verificationCode})`,
    );

    for (const result of [onboarding, consent, share, verification]) {
      expect(result.fields.map((field) => field.name)).toHaveLength(1);
      expect(result.rows).toEqual([{ [result.fields[0]?.name ?? ""]: clinicA.clinicId }]);
    }
  });
});
