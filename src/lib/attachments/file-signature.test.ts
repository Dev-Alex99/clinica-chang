import { describe, expect, it } from "vitest";
import { matchesFileSignature } from "./file-signature";

describe("matchesFileSignature", () => {
  it("accepts content matching the declared type", () => {
    expect(matchesFileSignature(new TextEncoder().encode("%PDF-1.7"), "application/pdf")).toBe(
      true,
    );
  });

  it("rejects disguised or unknown content", () => {
    const html = new TextEncoder().encode("<script>alert(1)</script>");
    expect(matchesFileSignature(html, "image/png")).toBe(false);
    expect(matchesFileSignature(html, "text/html")).toBe(false);
  });
});
