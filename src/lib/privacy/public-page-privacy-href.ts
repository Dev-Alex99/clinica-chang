import { logger } from "@/lib/logger";
import { findPrivacyNoticeHrefByToken } from "./public-page-privacy-link";
import type { PublicPageTokenLocator } from "./public-page-privacy-link";

/**
 * The privacy notice link of a public page's footer. A lookup that fails (database briefly
 * unavailable) leaves the footer without the link rather than failing the page; nothing of the
 * token or the patient is logged.
 */
export async function privacyNoticeHrefOfPublicPage(
  locator: PublicPageTokenLocator,
  rawToken: string,
): Promise<string | null> {
  try {
    return await findPrivacyNoticeHrefByToken(locator, rawToken);
  } catch (error: unknown) {
    logger.warn("Privacy notice link unavailable for a public page", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return null;
  }
}
