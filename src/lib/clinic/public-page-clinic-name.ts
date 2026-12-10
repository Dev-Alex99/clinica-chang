import { getPlatformName } from "@/lib/env";

/**
 * Name shown in the title of a public page opened by a token (cadastro, termo): the clinic that
 * issued the link, as the page's own lookup reports it. An invalid, used or expired link has no
 * clinic to show, so the title names the platform instead; the page itself explains the error.
 */
export async function publicPageClinicName(
  lookup: () => Promise<{ readonly clinicName: string }>,
): Promise<string> {
  try {
    return (await lookup()).clinicName;
  } catch {
    return getPlatformName();
  }
}
