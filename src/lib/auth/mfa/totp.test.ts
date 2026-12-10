import { describe, expect, it } from "vitest";
import {
  buildOtpauthUri,
  decodeBase32,
  encodeBase32,
  matchTotpStep,
  totpCodeAt,
} from "./totp";

// RFC 6238 Appendix B: the SHA-1 seed is the ASCII string "12345678901234567890".
const RFC_SECRET = Buffer.from("12345678901234567890", "ascii");

describe("TOTP (RFC 6238, HMAC-SHA1, 30 s steps)", () => {
  it.each([
    [59, "94287082"],
    [1111111109, "07081804"],
    [1111111111, "14050471"],
    [1234567890, "89005924"],
    [2000000000, "69279037"],
    [20000000000, "65353130"],
  ])("matches the RFC 6238 test vector at t=%i", (unixSeconds, expected) => {
    expect(totpCodeAt(RFC_SECRET, unixSeconds, 8)).toBe(expected);
  });

  it("produces 6-digit codes by default, as authenticator apps do", () => {
    expect(totpCodeAt(RFC_SECRET, 1111111109)).toBe("081804");
  });

  it("accepts the current and adjacent steps and reports which step matched", () => {
    const now = 1111111111;
    const currentStep = Math.floor(now / 30);

    expect(matchTotpStep(RFC_SECRET, totpCodeAt(RFC_SECRET, now), now)).toBe(currentStep);
    expect(matchTotpStep(RFC_SECRET, totpCodeAt(RFC_SECRET, now - 30), now)).toBe(currentStep - 1);
    expect(matchTotpStep(RFC_SECRET, totpCodeAt(RFC_SECRET, now + 30), now)).toBe(currentStep + 1);
  });

  it("rejects codes outside the tolerance window and malformed input", () => {
    const now = 1111111111;

    expect(matchTotpStep(RFC_SECRET, totpCodeAt(RFC_SECRET, now - 90), now)).toBeNull();
    expect(matchTotpStep(RFC_SECRET, "12345", now)).toBeNull();
    expect(matchTotpStep(RFC_SECRET, "abcdef", now)).toBeNull();
    expect(matchTotpStep(RFC_SECRET, "", now)).toBeNull();
  });

  it("tolerates spaces typed between digit groups", () => {
    const now = 1111111111;
    const code = totpCodeAt(RFC_SECRET, now);

    expect(matchTotpStep(RFC_SECRET, `${code.slice(0, 3)} ${code.slice(3)}`, now)).toBe(
      Math.floor(now / 30),
    );
  });
});

describe("Base32 (RFC 4648, unpadded)", () => {
  it.each([
    ["f", "MY"],
    ["fo", "MZXQ"],
    ["foo", "MZXW6"],
    ["foob", "MZXW6YQ"],
    ["fooba", "MZXW6YTB"],
    ["foobar", "MZXW6YTBOI"],
  ])("encodes %s as %s and decodes it back", (plain, encoded) => {
    expect(encodeBase32(Buffer.from(plain, "ascii"))).toBe(encoded);
    expect(decodeBase32(encoded).toString("ascii")).toBe(plain);
  });

  it("decodes lowercase, spaced and padded input", () => {
    expect(decodeBase32("mzxw 6ytb oi======").toString("ascii")).toBe("foobar");
  });

  it("rejects characters outside the alphabet", () => {
    expect(() => decodeBase32("MZXW1")).toThrow();
  });
});

describe("otpauth provisioning URI", () => {
  it("encodes issuer, account and secret for authenticator apps", () => {
    const uri = buildOtpauthUri({
      secret: Buffer.from("foobar", "ascii"),
      issuer: "Clínica Chang",
      accountName: "ana@clinicachang.cloud",
    });

    expect(uri).toBe(
      "otpauth://totp/Cl%C3%ADnica%20Chang:ana%40clinicachang.cloud?secret=MZXW6YTBOI&issuer=Cl%C3%ADnica%20Chang&algorithm=SHA1&digits=6&period=30",
    );
  });
});
