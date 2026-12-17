import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { clinics } from "@/db/schema";
import { locateTenantScope } from "@/db/tenant-scope";
import { privacyNoticePath } from "./privacy-notice-path";

/** The public links whose pages carry the issuing clinic's privacy notice in their footer. */
export type PublicPageTokenLocator = "onboardingToken" | "consentToken" | "shareToken";

/**
 * Path of the privacy notice of the clinic that issued a public link (pré-cadastro, termo,
 * documento), found by the link's token as its page finds the clinic; `null` when the token finds
 * no ACTIVE clinic. These tokens are stored as the sha-256 hex of the raw token.
 */
export async function findPrivacyNoticeHrefByToken(
  locator: PublicPageTokenLocator,
  rawToken: string,
  database?: AppDatabase,
): Promise<string | null> {
  const token = rawToken.trim();
  if (token.length === 0) {
    return null;
  }
  const tokenHash = createHash("sha256").update(token).digest("hex");
  const scope = await locateTenantScope(locator, tokenHash, database);
  if (scope === null) {
    return null;
  }
  const [clinic] = await scope.run((tx) =>
    tx.select({ slug: clinics.slug }).from(clinics).where(eq(clinics.id, scope.clinicId)).limit(1),
  );
  return clinic === undefined ? null : privacyNoticePath(clinic.slug);
}
