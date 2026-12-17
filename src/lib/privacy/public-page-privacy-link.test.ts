import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { clinics } from "@/db/schema";
import { createOnboardingLink } from "@/lib/onboarding/onboarding-service";
import { secretaryActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { findPrivacyNoticeHrefByToken } from "./public-page-privacy-link";

describe("Privacy notice link of a public page opened by a token (legal ticket 3)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
  });

  afterAll(async () => {
    await databases.end();
  });

  it("points to the notice of the clinic that issued the token, and to nothing for an unknown one", async () => {
    const secretary = secretaryActor(await clinic.fixtures.user({ roles: ["SECRETARY"] }));
    const link = await createOnboardingLink(clinic.scope, secretary, {});
    const [row] = await databases.owner
      .select({ slug: clinics.slug })
      .from(clinics)
      .where(eq(clinics.id, clinic.clinicId));

    expect(
      await findPrivacyNoticeHrefByToken("onboardingToken", ` ${link.token} `, databases.app),
    ).toBe(`/privacidade/${row?.slug ?? "?"}`);
    expect(
      await findPrivacyNoticeHrefByToken("consentToken", link.token, databases.app),
    ).toBeNull();
    expect(await findPrivacyNoticeHrefByToken("shareToken", "", databases.app)).toBeNull();
  });
});
