import { getPlatformName } from "@/lib/env";

/**
 * The clinic that issued the link of a public page opened by a token (cadastro, termo), as the
 * page's own lookup reports it; `null` when the link is invalid, used or expired, so the page
 * shows the platform's brand and explains the error itself.
 */
export async function findPublicPageClinicName(
  lookup: () => Promise<{ readonly clinicName: string }>,
): Promise<string | null> {
  try {
    return (await lookup()).clinicName;
  } catch {
    return null;
  }
}

/**
 * Name shown in the title of a public page opened by a token: the issuing clinic, or the
 * platform when the link has no clinic to show.
 */
export async function publicPageClinicName(
  lookup: () => Promise<{ readonly clinicName: string }>,
): Promise<string> {
  return (await findPublicPageClinicName(lookup)) ?? getPlatformName();
}
