import { describe, expect, it } from "vitest";
import robots from "./robots";

describe("robots.txt", () => {
  it("keeps every crawler out and points at no sitemap", () => {
    const rules = robots();
    expect(rules).toEqual({ rules: { userAgent: "*", disallow: "/" } });
    expect(rules.sitemap).toBeUndefined();
  });
});
