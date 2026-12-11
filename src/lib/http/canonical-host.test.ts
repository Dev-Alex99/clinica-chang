import { describe, expect, it } from "vitest";
import { parseCanonicalHost } from "./canonical-host";

describe("parseCanonicalHost", () => {
  it("reads a bare host name, normalised to lower case", () => {
    expect(parseCanonicalHost(" App.CuraDesk.com.br ")).toBe("app.curadesk.com.br");
  });

  it.each([undefined, "", "   "])("means no canonical host for %j", (value) => {
    expect(parseCanonicalHost(value)).toBeNull();
  });

  it.each(["https://app.curadesk.com.br", "app.curadesk.com.br/", "app.curadesk.com.br:443"])(
    "rejects %j, which is not a bare host name",
    (value) => {
      expect(() => parseCanonicalHost(value)).toThrow(/CANONICAL_HOST/);
    },
  );
});
