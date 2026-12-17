import { mkdtempSync, readFileSync, statSync, chmodSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { rehearsalPayloadSchema, REHEARSAL_CLINIC_NAME } from "./rehearsal-clinic-profile";
import {
  createRehearsalCredentialsFile,
  readRehearsalCredentialsFile,
  RehearsalCredentialsError,
  toProvisionPayload,
} from "./rehearsal-credentials";

function scratchFile(): string {
  return join(mkdtempSync(join(tmpdir(), "rehearsal-credentials-")), "curadesk", "ensaio.env");
}

describe("rehearsal credentials file (docs/14)", () => {
  it("creates a file only its owner can read, with a strong password and a TOTP secret per role", () => {
    const file = scratchFile();

    createRehearsalCredentialsFile(file);

    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect(statSync(join(file, "..")).mode & 0o077).toBe(0);
    const credentials = readRehearsalCredentialsFile(file);
    expect(credentials.clinicName).toBe(REHEARSAL_CLINIC_NAME);
    expect(credentials.accounts.SECRETARY.email).toBe("recepcao@ensaio.curadesk.invalid");
    expect(credentials.accounts.ADMIN.email).toBe("caixa@ensaio.curadesk.invalid");
    const passwords = Object.values(credentials.accounts).map((account) => account.password);
    expect(new Set(passwords).size).toBe(4);
    for (const password of passwords) {
      expect(password.length).toBeGreaterThanOrEqual(32);
    }
    expect(readFileSync(file, "utf8")).toContain(`"${REHEARSAL_CLINIC_NAME}"`);
  });

  it("never overwrites an existing file", () => {
    const file = scratchFile();
    createRehearsalCredentialsFile(file);
    const before = readFileSync(file, "utf8");

    expect(() => createRehearsalCredentialsFile(file)).toThrow(RehearsalCredentialsError);
    expect(readFileSync(file, "utf8")).toBe(before);
  });

  it("refuses to read a file that others can read", () => {
    const file = scratchFile();
    createRehearsalCredentialsFile(file);
    chmodSync(file, 0o644);

    expect(() => readRehearsalCredentialsFile(file)).toThrow(/chmod 600/);
  });

  it("refuses a file with a missing value, naming the variable and never its value", () => {
    const file = scratchFile();
    createRehearsalCredentialsFile(file);
    const text = readFileSync(file, "utf8");
    const withoutPassword = text
      .split("\n")
      .filter((line) => !line.startsWith("CURADESK_REHEARSAL_DOCTOR_PASSWORD="))
      .join("\n");
    writeFileSync(file, withoutPassword, { mode: 0o600 });

    expect(() => readRehearsalCredentialsFile(file)).toThrow("CURADESK_REHEARSAL_DOCTOR_PASSWORD");
  });

  it("turns the file into the payload of rehearsal-provision, secrets only", () => {
    const file = scratchFile();
    createRehearsalCredentialsFile(file);
    const credentials = readRehearsalCredentialsFile(file);

    const payload = rehearsalPayloadSchema.parse(toProvisionPayload(credentials));

    expect(payload.accounts.PSYCHOLOGIST).toEqual({
      password: credentials.accounts.PSYCHOLOGIST.password,
      totpSecret: credentials.accounts.PSYCHOLOGIST.totpSecret,
    });
    expect(JSON.stringify(payload)).not.toContain("@");
  });
});
