import { describe, expect, it } from "vitest";
import { checkMutationRequest } from "./request-guard";

const LIMIT = 100;

function check(method: string, headers: Record<string, string>) {
  return checkMutationRequest(method, new Headers(headers), LIMIT);
}

describe("checkMutationRequest", () => {
  it("ignores safe methods", () => {
    expect(check("GET", { "sec-fetch-site": "cross-site" })).toBeNull();
  });

  it("rejects cross-site and sibling-subdomain mutations", () => {
    expect(check("POST", { "sec-fetch-site": "cross-site" })?.status).toBe(403);
    expect(check("POST", { "sec-fetch-site": "same-site" })?.status).toBe(403);
    expect(check("POST", { origin: "https://evil.test", host: "clinic.test" })?.status).toBe(403);
  });

  it("accepts same-origin mutations within the limit", () => {
    expect(check("POST", { "sec-fetch-site": "same-origin", "content-length": "100" })).toBeNull();
    expect(check("PATCH", { origin: "https://clinic.test", host: "clinic.test" })).toBeNull();
  });

  it("rejects oversized or unmeasured bodies", () => {
    expect(check("POST", { "content-length": "101" })?.status).toBe(413);
    expect(check("POST", { "transfer-encoding": "chunked" })?.status).toBe(411);
  });
});
