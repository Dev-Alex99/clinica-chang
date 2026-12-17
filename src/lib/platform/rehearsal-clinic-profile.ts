import { z } from "zod";

/**
 * The rehearsal clinic ("ensayo general", docs/14): a dedicated clinic in production where a
 * simulated day runs with fake patients, because signed records and audit logs are immutable and
 * must never mix with a real clinic's. This module has no server dependencies: the operator CLI,
 * the credentials script and the Playwright rehearsal suite all read it.
 */

/** The exact display name the rehearsal suite requires before it touches anything. */
export const REHEARSAL_CLINIC_NAME = "Clínica Ensaio CuraDesk";

/** Where the rehearsal clinic and its accounts live; tests use their own to stay independent. */
export interface RehearsalTarget {
  readonly slug: string;
  readonly verificationPrefix: string;
  /** Domain of the accounts' e-mails; `.invalid` (RFC 2606) never reaches a real mailbox. */
  readonly emailDomain: string;
}

export const REHEARSAL_TARGET: RehearsalTarget = {
  slug: "clinica-ensaio-curadesk",
  verificationPrefix: "ENS",
  emailDomain: "ensaio.curadesk.invalid",
};

/** Obviously fake profile data: enough for a controlled prescription (phone, address). */
export const REHEARSAL_CLINIC_PROFILE = {
  legalName: "Clínica Ensaio CuraDesk (teste interno, sem pacientes reais)",
  // The CNPJ every Brazilian validator documentation uses as its example.
  cnpj: "11.444.777/0001-61",
  cnes: "9999999",
  phone: "(71) 0000-0000",
  email: `contato@${REHEARSAL_TARGET.emailDomain}`,
  addressStreet: "Endereço de ensaio, sem atendimento real",
  addressNumber: "0",
  addressNeighborhood: "Ensaio",
  addressCep: "40000000",
  addressUf: "BA",
  city: "Salvador",
} as const;

export const REHEARSAL_ROLES = ["SECRETARY", "DOCTOR", "PSYCHOLOGIST", "ADMIN"] as const;
export type RehearsalRole = (typeof REHEARSAL_ROLES)[number];

export interface RehearsalAccountProfile {
  readonly localPart: string;
  readonly fullName: string;
  /** Infix of the account's variables in the credentials file (`CURADESK_REHEARSAL_<key>_…`). */
  readonly envKey: string;
  /** Council registration (fake numbers, far above any real CRM-BA / CRP-03), for clinicians. */
  readonly council: {
    readonly type: "CRM" | "CRP";
    readonly number: string;
    readonly specialtyCode: string;
    readonly roomCode: string;
  } | null;
}

/** One account per role; the ADMIN is also the cashier and reads the audit console. */
export const REHEARSAL_ACCOUNTS: Readonly<Record<RehearsalRole, RehearsalAccountProfile>> = {
  SECRETARY: {
    localPart: "recepcao",
    fullName: "Recepção Ensaio",
    envKey: "RECEPTION",
    council: null,
  },
  DOCTOR: {
    localPart: "medico",
    fullName: "Médico Ensaio",
    envKey: "DOCTOR",
    council: {
      type: "CRM",
      number: "990001",
      specialtyCode: "GENERAL_MEDICINE",
      roomCode: "CONS-01",
    },
  },
  PSYCHOLOGIST: {
    localPart: "psicologa",
    fullName: "Psicóloga Ensaio",
    envKey: "PSYCHOLOGIST",
    council: { type: "CRP", number: "990001", specialtyCode: "PSYCHOLOGY", roomCode: "PSI-01" },
  },
  ADMIN: { localPart: "caixa", fullName: "Caixa Ensaio", envKey: "CASHIER", council: null },
};

export function rehearsalEmail(role: RehearsalRole, target: RehearsalTarget): string {
  return `${REHEARSAL_ACCOUNTS[role].localPart}@${target.emailDomain}`;
}

/** At least 24 characters: the kit generates 32 random URL-safe ones. */
export const REHEARSAL_MIN_PASSWORD_LENGTH = 24;

const accountSecretsSchema = z.object({
  password: z.string().min(REHEARSAL_MIN_PASSWORD_LENGTH).max(128),
  /** Base32 of a 160-bit TOTP secret, as the authenticator apps read it. */
  totpSecret: z.string().regex(/^[A-Z2-7]{32}$/, "TOTP secret: 32 base32 characters."),
});

export type RehearsalAccountSecrets = z.infer<typeof accountSecretsSchema>;

/**
 * What the operator pipes into `clinic-admin rehearsal-provision`: a password and a TOTP secret
 * per role, generated on the operator's machine. The e-mails are not in it: the command derives
 * them, so it can never set the credentials of any other account.
 */
export const rehearsalPayloadSchema = z
  .object({
    version: z.literal(1),
    accounts: z
      .object({
        SECRETARY: accountSecretsSchema,
        DOCTOR: accountSecretsSchema,
        PSYCHOLOGIST: accountSecretsSchema,
        ADMIN: accountSecretsSchema,
      })
      .strict(),
  })
  .strict();

export type RehearsalPayload = z.infer<typeof rehearsalPayloadSchema>;
