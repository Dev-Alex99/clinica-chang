import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RequestTimeoutError, requestFailureMessage, timedFetch } from "./timed-fetch";

/** A request on a half-open connection: no answer ever comes, only the abort ends it. */
function stubNeverAnsweringFetch(): void {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(
      (_input, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener("abort", () => {
            reject(init.signal?.reason);
          });
        }),
    ),
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  stubNeverAnsweringFetch();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("timedFetch", () => {
  it("gives up after 30 s with a RequestTimeoutError", async () => {
    const outcome = timedFetch("/api/v1/encounters").catch((error: unknown) => error);

    await vi.advanceTimersByTimeAsync(30_000);

    const error = await outcome;
    expect(error).toBeInstanceOf(RequestTimeoutError);
    expect(requestFailureMessage(error, "Erro de conexão.")).toBe(
      "A conexão demorou demais. Verifique a rede e tente novamente.",
    );
  });

  it("lets a long request (upload, PDF) run for two minutes", async () => {
    let settled = false;
    const outcome = timedFetch("/api/v1/attachments", { method: "POST", timeout: "long" })
      .catch((error: unknown) => error)
      .finally(() => {
        settled = true;
      });

    await vi.advanceTimersByTimeAsync(119_000);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1_000);

    expect(await outcome).toBeInstanceOf(RequestTimeoutError);
  });

  it("rejects with the caller's own reason when the caller aborts first", async () => {
    const controller = new AbortController();
    const outcome = timedFetch("/api/public/cep/40000000", { signal: controller.signal }).catch(
      (error: unknown) => error,
    );

    const reason = new DOMException("superseded", "AbortError");
    controller.abort(reason);

    expect(await outcome).toBe(reason);
  });

  it("keeps the connection message for a failure that is not a timeout", () => {
    expect(requestFailureMessage(new TypeError("Failed to fetch"), "Erro de conexão.")).toBe(
      "Erro de conexão.",
    );
  });
});
