import { wipeLocalDrafts } from "./local-draft/local-drafts";
import { beginSignOut } from "./session-store";
import { timedFetch } from "./timed-fetch";

/**
 * Ends the session. The session's requests and streams stop first, so none of them gets a 401
 * from the server once the logout went through. The encrypted local copies of drafts on this
 * browser, and their keys, are wiped (ticket fiabilidad/01). Resolves even when the logout request
 * fails: the user leaves either way.
 */
export async function signOut(): Promise<void> {
  beginSignOut();
  const wiped = wipeLocalDrafts();
  try {
    await timedFetch("/api/auth/logout", { method: "POST", credentials: "same-origin" });
  } catch {
    // Proceed to the login page even if the network request fails.
  }
  await wiped;
}
