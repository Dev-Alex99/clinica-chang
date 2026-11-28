import { describe, expect, it } from "vitest";
import { hashPassword, verifyPassword } from "./password";

describe("Password hashing and verification (scrypt)", () => {
  it("produces unique salted hashes for the same password", async () => {
    const hashA = await hashPassword("ClinicaChang#2026!");
    const hashB = await hashPassword("ClinicaChang#2026!");

    expect(hashA).not.toBe(hashB);
    expect(hashA.startsWith("scrypt$N=16384,r=8,p=1$")).toBe(true);
    expect(hashB.startsWith("scrypt$N=16384,r=8,p=1$")).toBe(true);

    const partsA = hashA.split("$");
    expect(partsA).toHaveLength(4);
    expect(partsA[2]).toHaveLength(32); // 16-byte random salt in hex
    expect(partsA[3]).toHaveLength(128); // 64-byte derived key in hex
  });

  it("verifies valid passwords against their generated hashes", async () => {
    const plain = "S3nhaForte@Bahia!";
    const storedHash = await hashPassword(plain);

    await expect(verifyPassword(plain, storedHash)).resolves.toBe(true);
  });

  it("rejects invalid passwords, empty inputs, and malformed hashes", async () => {
    const storedHash = await hashPassword("CorrectPassword!1");

    await expect(verifyPassword("WrongPassword!1", storedHash)).resolves.toBe(false);
    await expect(verifyPassword("correctpassword!1", storedHash)).resolves.toBe(false);
    await expect(verifyPassword("", storedHash)).resolves.toBe(false);
    await expect(verifyPassword("CorrectPassword!1", "")).resolves.toBe(false);
    await expect(verifyPassword("CorrectPassword!1", "not-a-valid-hash")).resolves.toBe(
      false,
    );
    await expect(
      verifyPassword("CorrectPassword!1", "bcrypt$N=16384,r=8,p=1$abcd$ef01"),
    ).resolves.toBe(false);
    await expect(
      verifyPassword(
        "CorrectPassword!1",
        "scrypt$N=12345,r=8,p=1$0123456789abcdef0123456789abcdef$0123456789abcdef0123456789abcdef",
      ),
    ).resolves.toBe(false);
  });

  it("rejects hashing an empty password", async () => {
    await expect(hashPassword("")).rejects.toThrow("Password must not be empty");
  });
});
