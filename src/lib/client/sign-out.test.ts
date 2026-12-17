import { afterEach, describe, expect, it, vi } from "vitest";
import { apiFetch } from "./api-fetch";
import { localDrafts } from "./local-draft/local-drafts";
import {
  getSessionExpiredSnapshot,
  notifySessionRestored,
  subscribeSessionState,
} from "./session-store";
import { signOut } from "./sign-out";

/** Resolves once the event loop has run the pending callbacks. */
function settle(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

/** A `fetch` whose API calls hang until aborted, and whose logout answers at once. */
function stubNetwork(): { readonly apiRequests: RequestInit[] } {
  const apiRequests: RequestInit[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      if (input === "/api/auth/logout") {
        return new Response(null, { status: 204 });
      }
      apiRequests.push(init ?? {});
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("The operation was aborted.", "AbortError"));
        });
      });
    }),
  );
  return { apiRequests };
}

describe("signOut", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    notifySessionRestored();
  });

  it("cancels the requests in flight, and they never settle for the screen that sent them", async () => {
    const { apiRequests } = stubNetwork();
    const settled = vi.fn();
    void apiFetch("/api/v1/encounters?mineOnly=true").then(settled, settled);

    await signOut();
    await settle();

    expect(apiRequests).toHaveLength(1);
    expect(apiRequests[0]?.signal?.aborted).toBe(true);
    expect(settled).not.toHaveBeenCalled();
  });

  it("sends no request that starts while the user is leaving", async () => {
    const { apiRequests } = stubNetwork();
    await signOut();

    const settled = vi.fn();
    void apiFetch("/api/v1/encounters?mineOnly=true").then(settled, settled);
    await settle();

    expect(apiRequests).toEqual([]);
    expect(settled).not.toHaveBeenCalled();
  });

  it("never opens the re-login dialog for a 401 that answers a request of the leaving session", async () => {
    let answerPoll: (response: Response) => void = () => undefined;
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (input) =>
        input === "/api/auth/logout"
          ? new Response(null, { status: 204 })
          : new Promise<Response>((resolve) => {
              answerPoll = resolve;
            }),
      ),
    );
    const listener = vi.fn();
    const unsubscribe = subscribeSessionState(listener);
    void apiFetch("/api/v1/encounters?mineOnly=true");

    await signOut();
    // A server that ignores the abort still answers 401 once the session is gone.
    answerPoll(new Response(null, { status: 401 }));
    await settle();
    unsubscribe();

    expect(getSessionExpiredSnapshot()).toBe(false);
    expect(listener).not.toHaveBeenCalled();
  });

  it("leaves even when the logout request fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );

    await expect(signOut()).resolves.toBeUndefined();
  });

  it("wipes the encrypted local copies of drafts, even when the logout request fails", async () => {
    const owner = { userId: "user-doctor", clinicId: "clinic-a" };
    await localDrafts.save(owner, "clinical-encounter:enc-1", {
      snapshot: "texto não salvo",
      baseUpdatedAt: null,
    });
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );

    await signOut();

    await expect(localDrafts.read(owner, "clinical-encounter:enc-1")).resolves.toBeNull();
  });

  it("lets the next session's requests through once the user signs in again", async () => {
    stubNetwork();
    await signOut();
    notifySessionRestored();
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () => Response.json({ data: [] })),
    );

    const response = await apiFetch("/api/v1/encounters?mineOnly=true");

    expect(response.status).toBe(200);
  });
});
