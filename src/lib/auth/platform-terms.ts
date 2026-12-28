import { and, eq } from "drizzle-orm";
import type { PlatformDb } from "@/db";
import { userTermsAcceptances } from "@/db/schema";
import { CURRENT_PLATFORM_TERMS_VERSION } from "@/lib/privacy/platform-terms-content";

export const TERMS_ACCEPTANCE_REQUIRED_MESSAGE =
  "É necessário aceitar os Termos de Uso da Plataforma para continuar.";

/**
 * Returns `true` when `userId` has an acceptance record for `termsVersion` (defaults to the
 * current platform version). Used by session resolution, login and the acceptance gate.
 */
export async function hasAcceptedPlatformTerms(
  db: PlatformDb,
  userId: string,
  termsVersion: string = CURRENT_PLATFORM_TERMS_VERSION,
): Promise<boolean> {
  const [row] = await db
    .select({ id: userTermsAcceptances.id })
    .from(userTermsAcceptances)
    .where(
      and(
        eq(userTermsAcceptances.userId, userId),
        eq(userTermsAcceptances.termsVersion, termsVersion),
      ),
    )
    .limit(1);
  return row !== undefined;
}
