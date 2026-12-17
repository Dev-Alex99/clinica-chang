import { randomBytes } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { z } from "zod";
import { encodeBase32, generateTotpSecret } from "@/lib/auth/mfa/totp";
import {
  REHEARSAL_ACCOUNTS,
  REHEARSAL_CLINIC_NAME,
  REHEARSAL_ROLES,
  REHEARSAL_TARGET,
  rehearsalEmail,
} from "./rehearsal-clinic-profile";
import type { RehearsalPayload, RehearsalRole } from "./rehearsal-clinic-profile";

/**
 * The rehearsal credentials file (`~/.config/curadesk/ensaio.env`, mode 600): the only place the
 * rehearsal accounts' passwords and TOTP secrets are written. It is generated on the operator's
 * machine; `clinic-admin rehearsal-provision` receives its secrets through a pipe and the
 * Playwright rehearsal reads it to sign in. Nothing here prints a secret.
 */

export const DEFAULT_REHEARSAL_CREDENTIALS_FILE = join(
  homedir(),
  ".config",
  "curadesk",
  "ensaio.env",
);

const PREFIX = "CURADESK_REHEARSAL_";
const CLINIC_NAME_KEY = `${PREFIX}CLINIC_NAME`;

/** Names the file and the variable, never a value. */
export class RehearsalCredentialsError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RehearsalCredentialsError";
  }
}

export interface RehearsalAccountCredentials {
  readonly email: string;
  readonly password: string;
  readonly totpSecret: string;
}

export interface RehearsalCredentials {
  readonly clinicName: string;
  readonly accounts: Readonly<Record<RehearsalRole, RehearsalAccountCredentials>>;
}

function variable(role: RehearsalRole, field: "EMAIL" | "PASSWORD" | "TOTP_SECRET"): string {
  return `${PREFIX}${REHEARSAL_ACCOUNTS[role].envKey}_${field}`;
}

function formatCredentials(credentials: RehearsalCredentials): string {
  const lines = [
    "# CuraDesk rehearsal clinic (docs/14). Secrets: keep this file mode 600 and never share it.",
    `${CLINIC_NAME_KEY}="${credentials.clinicName}"`,
  ];
  for (const role of REHEARSAL_ROLES) {
    const account = credentials.accounts[role];
    lines.push(
      `${variable(role, "EMAIL")}=${account.email}`,
      `${variable(role, "PASSWORD")}=${account.password}`,
      `${variable(role, "TOTP_SECRET")}=${account.totpSecret}`,
    );
  }
  return `${lines.join("\n")}\n`;
}

function generateAccount(role: RehearsalRole): RehearsalAccountCredentials {
  return {
    email: rehearsalEmail(role, REHEARSAL_TARGET),
    password: randomBytes(24).toString("base64url"),
    totpSecret: encodeBase32(generateTotpSecret()),
  };
}

/**
 * Writes new random credentials to `file` (its folder created mode 700, the file mode 600).
 * Refuses to replace an existing file: its secrets may be the ones production holds.
 */
export function createRehearsalCredentialsFile(file: string): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const accounts = {
    SECRETARY: generateAccount("SECRETARY"),
    DOCTOR: generateAccount("DOCTOR"),
    PSYCHOLOGIST: generateAccount("PSYCHOLOGIST"),
    ADMIN: generateAccount("ADMIN"),
  };
  try {
    writeFileSync(file, formatCredentials({ clinicName: REHEARSAL_CLINIC_NAME, accounts }), {
      flag: "wx",
      mode: 0o600,
    });
  } catch (error: unknown) {
    if (error instanceof Error && "code" in error && error.code === "EEXIST") {
      throw new RehearsalCredentialsError(
        `${file} already exists; delete it first to generate new credentials.`,
      );
    }
    throw error;
  }
  // `mode` is filtered by the umask: make sure of it.
  chmodSync(file, 0o600);
}

function parseLines(text: string): Map<string, string> {
  const values = new Map<string, string>();
  for (const rawLine of text.split("\n")) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith("#")) {
      continue;
    }
    const separator = line.indexOf("=");
    if (separator <= 0) {
      continue;
    }
    const value = line.slice(separator + 1).trim();
    const unquoted =
      value.length >= 2 && value.startsWith('"') && value.endsWith('"')
        ? value.slice(1, -1)
        : value;
    values.set(line.slice(0, separator).trim(), unquoted);
  }
  return values;
}

const accountSchema = z.object({
  email: z.string().email(),
  password: z.string().min(24),
  totpSecret: z.string().regex(/^[A-Z2-7]{32}$/),
});

/** Reads and validates the file; refuses one that its group or others may read. */
export function readRehearsalCredentialsFile(file: string): RehearsalCredentials {
  let mode: number;
  try {
    mode = statSync(file).mode;
  } catch {
    throw new RehearsalCredentialsError(
      `${file} does not exist; create it with \`pnpm rehearsal:credentials init\`.`,
    );
  }
  if ((mode & 0o077) !== 0) {
    throw new RehearsalCredentialsError(`${file} is readable by others; run chmod 600 on it.`);
  }
  const values = parseLines(readFileSync(file, "utf8"));
  const read = (name: string): string => {
    const value = values.get(name);
    if (value === undefined || value.length === 0) {
      throw new RehearsalCredentialsError(`${file} has no ${name}.`);
    }
    return value;
  };
  const account = (role: RehearsalRole): RehearsalAccountCredentials => {
    const parsed = accountSchema.safeParse({
      email: read(variable(role, "EMAIL")),
      password: read(variable(role, "PASSWORD")),
      totpSecret: read(variable(role, "TOTP_SECRET")),
    });
    if (!parsed.success) {
      const field = String(parsed.error.issues[0]?.path[0] ?? "value");
      throw new RehearsalCredentialsError(`${file} has an invalid ${field} for ${role}.`);
    }
    return parsed.data;
  };
  return {
    clinicName: read(CLINIC_NAME_KEY),
    accounts: {
      SECRETARY: account("SECRETARY"),
      DOCTOR: account("DOCTOR"),
      PSYCHOLOGIST: account("PSYCHOLOGIST"),
      ADMIN: account("ADMIN"),
    },
  };
}

/** What `clinic-admin rehearsal-provision` reads on stdin: the secrets, no e-mail. */
export function toProvisionPayload(credentials: RehearsalCredentials): RehearsalPayload {
  const secrets = (role: RehearsalRole) => ({
    password: credentials.accounts[role].password,
    totpSecret: credentials.accounts[role].totpSecret,
  });
  return {
    version: 1,
    accounts: {
      SECRETARY: secrets("SECRETARY"),
      DOCTOR: secrets("DOCTOR"),
      PSYCHOLOGIST: secrets("PSYCHOLOGIST"),
      ADMIN: secrets("ADMIN"),
    },
  };
}
