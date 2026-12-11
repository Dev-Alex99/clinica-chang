import { createHash, randomBytes } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import { z, ZodError } from "zod";
import type { AppDatabase } from "@/db";
import { clinics, patientOnboardingLinks, patients } from "@/db/schema";
import { locateTenantScope } from "@/db/tenant-scope";
import type { ClinicId, TenantScope, TenantTx } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { AuthorizationError, canAccessResource } from "@/lib/auth/rbac";
import { recordOnboardingAllergyReport } from "@/lib/clinical/allergy-report-service";
import { hasRole } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { createPatientSchema } from "@/lib/patients/patient-schemas";
import type { CreatePatientInput, ParsedCreatePatientInput } from "@/lib/patients/patient-schemas";
import { stripNonDigits } from "@/lib/validators/br";

const ONBOARDING_TOKEN_BYTES = 32;
const DEFAULT_EXPIRES_IN_HOURS = 24;
const MAX_EXPIRES_IN_HOURS = 168; // 7 days
const LIST_ONBOARDING_LINKS_LIMIT = 20;

export const ONBOARDING_LINK_INVALID_MESSAGE_PT_BR =
  "Este link de pré-cadastro já foi utilizado ou expirou.";

export const ONBOARDING_EXISTING_PATIENT_MESSAGE_PT_BR =
  "Cadastro recebido! Seus dados já constavam na clínica e nossa recepção confirmará na chegada.";

export const ONBOARDING_CREATED_PATIENT_MESSAGE_PT_BR =
  "Pré-cadastro concluído com sucesso! Nossa recepção confirmará seus dados na chegada.";

export type OnboardingLinkInvalidReason = "NOT_FOUND" | "USED" | "EXPIRED";

export type OnboardingLinkStatus = "ACTIVE" | "USED" | "EXPIRED";

/**
 * Typed domain error mapped to HTTP 404 (not found / malformed) or 410 (used / expired).
 * Always exposes a safe pt-BR message without leaking token or patient state.
 */
export class OnboardingLinkInvalidError extends Error {
  public readonly statusCode: 404 | 410;
  public readonly code:
    "ONBOARDING_LINK_NOT_FOUND" | "ONBOARDING_LINK_USED" | "ONBOARDING_LINK_EXPIRED";
  public readonly reason: OnboardingLinkInvalidReason;
  public readonly userMessagePtBr = ONBOARDING_LINK_INVALID_MESSAGE_PT_BR;

  constructor(reason: OnboardingLinkInvalidReason) {
    const statusCode = reason === "NOT_FOUND" ? 404 : 410;
    const code =
      reason === "NOT_FOUND"
        ? "ONBOARDING_LINK_NOT_FOUND"
        : reason === "USED"
          ? "ONBOARDING_LINK_USED"
          : "ONBOARDING_LINK_EXPIRED";

    super(`Onboarding link is invalid (${reason})`);
    this.name = "OnboardingLinkInvalidError";
    this.statusCode = statusCode;
    this.code = code;
    this.reason = reason;
  }
}

export const createOnboardingLinkSchema = z
  .object({
    expectedName: z
      .string()
      .trim()
      .max(160, { message: "Nome esperado deve ter no máximo 160 caracteres." })
      .transform((value) => (value.length === 0 ? null : value))
      .nullable()
      .optional(),
    expectedPhone: z
      .string()
      .trim()
      .transform((value) => (value.length === 0 ? null : stripNonDigits(value)))
      .refine((value) => value === null || (value.length >= 10 && value.length <= 13), {
        message: "Telefone inválido. Informe DDD e número com 10 a 13 dígitos.",
      })
      .nullable()
      .optional(),
    expiresInHours: z
      .number({ invalid_type_error: "Validade em horas deve ser um número." })
      .int({ message: "Validade em horas deve ser um número inteiro." })
      .min(1, { message: "Validade mínima é de 1 hora." })
      .max(MAX_EXPIRES_IN_HOURS, {
        message: `Validade máxima é de ${MAX_EXPIRES_IN_HOURS} horas.`,
      })
      .default(DEFAULT_EXPIRES_IN_HOURS),
  })
  .strict();

export type CreateOnboardingLinkInput = z.input<typeof createOnboardingLinkSchema>;

const onboardingRegistrationExtrasSchema = z.object({
  lgpdConsent: z.literal(true, {
    errorMap: () => ({
      message: "É obrigatório aceitar o termo de consentimento LGPD para prosseguir.",
    }),
  }),
  reportedAllergies: z
    .string()
    .trim()
    .max(500, { message: "Alergias informadas devem ter no máximo 500 caracteres." })
    .transform((value) => (value.length === 0 ? null : value))
    .nullable()
    .optional(),
});

export type SubmitOnboardingRegistrationInput = CreatePatientInput & {
  readonly lgpdConsent: true;
  readonly reportedAllergies?: string | null;
};

export interface CreatedOnboardingLink {
  readonly id: string;
  readonly token: string;
  readonly path: string;
  readonly expectedName: string | null;
  readonly expectedPhone: string | null;
  readonly expiresAt: Date;
}

export interface OnboardingLinkListItem {
  readonly id: string;
  readonly expectedName: string | null;
  readonly expectedPhone: string | null;
  readonly expiresAt: Date;
  readonly usedAt: Date | null;
  readonly patientId: string | null;
  readonly createdAt: Date;
  readonly status: OnboardingLinkStatus;
}

export interface ValidatedOnboardingToken {
  readonly valid: true;
  readonly clinicName: string;
  readonly expectedName: string | null;
  readonly expiresAt: Date;
}

export interface OnboardingSubmissionResult {
  readonly status: "CREATED" | "EXISTING_PATIENT";
  readonly patientId: string | null;
  readonly message: string;
}

/**
 * Hashes a raw onboarding token with SHA-256 (64 lowercase hex characters) for storage/lookup.
 */
export function hashOnboardingToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function generateRawOnboardingToken(): string {
  return randomBytes(ONBOARDING_TOKEN_BYTES).toString("base64url");
}

function resolveActorRole(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

function assertCanManageOnboardingLinks(actor: AuthActor, action: "create" | "read"): void {
  const isAllowed = canAccessResource(actor, "patients", "create") || hasRole(actor, "ADMIN");
  if (!isAllowed) {
    throw new AuthorizationError({
      actorId: actor.userId,
      resource: "patients",
      action,
      userMessagePtBr: "Acesso negado para gerenciar links de pré-cadastro.",
    });
  }
}

function computeOnboardingLinkStatus(
  link: { readonly usedAt: Date | null; readonly expiresAt: Date },
  now: Date,
): OnboardingLinkStatus {
  if (link.usedAt !== null) {
    return "USED";
  }
  if (link.expiresAt.getTime() <= now.getTime()) {
    return "EXPIRED";
  }
  return "ACTIVE";
}

function parseOnboardingRegistrationInput(rawInput: unknown): {
  readonly patient: ParsedCreatePatientInput;
  readonly reportedAllergies: string | null;
} {
  const objectResult = z.record(z.string(), z.unknown()).safeParse(rawInput);
  if (!objectResult.success) {
    throw new ZodError(objectResult.error.issues);
  }

  const { lgpdConsent, reportedAllergies, ...patientPayload } = objectResult.data;

  const extrasResult = onboardingRegistrationExtrasSchema.safeParse({
    lgpdConsent,
    reportedAllergies,
  });
  const patientResult = createPatientSchema.safeParse(patientPayload);

  if (!extrasResult.success || !patientResult.success) {
    const combinedIssues = [
      ...(extrasResult.success ? [] : extrasResult.error.issues),
      ...(patientResult.success ? [] : patientResult.error.issues),
    ];
    throw new ZodError(combinedIssues);
  }

  return {
    patient: patientResult.data,
    reportedAllergies: extrasResult.data.reportedAllergies ?? null,
  };
}

/**
 * Generates a single-use patient onboarding link, persisting only the SHA-256 hash
 * of the 256-bit opaque token along with a fail-closed `ONBOARDING_LINK_CREATED` audit event.
 */
export async function createOnboardingLink(
  scope: TenantScope,
  actor: AuthActor,
  rawInput: CreateOnboardingLinkInput = {},
  clientMeta?: RequestClientMetadata,
): Promise<CreatedOnboardingLink> {
  assertCanManageOnboardingLinks(actor, "create");

  const parsed = createOnboardingLinkSchema.parse(rawInput);
  const id = generateUuidV7();
  const token = generateRawOnboardingToken();
  const tokenHash = hashOnboardingToken(token);
  const expiresAt = new Date(Date.now() + parsed.expiresInHours * 60 * 60 * 1000);

  const created = await scope.run(async (tx) => {
    const [inserted] = await tx
      .insert(patientOnboardingLinks)
      .values({
        id,
        tokenHash,
        createdByUserId: actor.userId,
        expectedName: parsed.expectedName ?? null,
        expectedPhone: parsed.expectedPhone ?? null,
        expiresAt,
      })
      .returning();

    if (inserted === undefined) {
      throw new Error("Onboarding link insert returned no row");
    }

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "ONBOARDING_LINK_CREATED",
      resourceType: "patient_onboarding_link",
      resourceId: inserted.id,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        expiresInHours: parsed.expiresInHours,
        hasExpectedName: inserted.expectedName !== null,
        hasExpectedPhone: inserted.expectedPhone !== null,
      },
    });

    return inserted;
  });

  return {
    id: created.id,
    token,
    path: `/cadastro/${token}`,
    expectedName: created.expectedName,
    expectedPhone: created.expectedPhone,
    expiresAt: created.expiresAt,
  };
}

/**
 * Lists the latest 20 onboarding links with computed lifecycle status (`ACTIVE | USED | EXPIRED`).
 */
export async function listOnboardingLinks(
  scope: TenantScope,
  actor: AuthActor,
): Promise<readonly OnboardingLinkListItem[]> {
  assertCanManageOnboardingLinks(actor, "read");

  const rows = await scope.run((tx) =>
    tx
      .select({
        id: patientOnboardingLinks.id,
        expectedName: patientOnboardingLinks.expectedName,
        expectedPhone: patientOnboardingLinks.expectedPhone,
        expiresAt: patientOnboardingLinks.expiresAt,
        usedAt: patientOnboardingLinks.usedAt,
        patientId: patientOnboardingLinks.patientId,
        createdAt: patientOnboardingLinks.createdAt,
      })
      .from(patientOnboardingLinks)
      .orderBy(desc(patientOnboardingLinks.createdAt))
      .limit(LIST_ONBOARDING_LINKS_LIMIT),
  );

  const now = new Date();
  return rows.map((row) => ({
    ...row,
    status: computeOnboardingLinkStatus(row, now),
  }));
}

/**
 * Scope of the clinic that issued an onboarding token (`locate_clinic_by_onboarding_token`). The
 * public route has no session: the link alone decides the clinic, whatever session the browser
 * holds. An unknown token, or one of a suspended clinic, is `NOT_FOUND` (404).
 */
async function scopeOfOnboardingToken(
  tokenHash: string,
  database: AppDatabase | undefined,
): Promise<TenantScope> {
  const scope = await locateTenantScope("onboardingToken", tokenHash, database);
  if (scope === null) {
    throw new OnboardingLinkInvalidError("NOT_FOUND");
  }
  return scope;
}

async function loadClinicDisplayName(tx: TenantTx, clinicId: ClinicId): Promise<string> {
  const [clinic] = await tx
    .select({ displayName: clinics.displayName })
    .from(clinics)
    .where(eq(clinics.id, clinicId))
    .limit(1);
  if (clinic === undefined) {
    throw new Error("Clinic of the onboarding scope is not visible");
  }
  return clinic.displayName;
}

/**
 * Public check validating whether a raw onboarding token is active and unused, in the clinic that
 * issued it. Throws `OnboardingLinkInvalidError` (404/410) when invalid, used, or expired.
 * `database` is the connection pool to use (tests pass the app-role pool).
 */
export async function validateOnboardingToken(
  rawToken: string,
  database?: AppDatabase,
): Promise<ValidatedOnboardingToken> {
  const trimmedToken = rawToken.trim();
  if (trimmedToken.length === 0) {
    throw new OnboardingLinkInvalidError("NOT_FOUND");
  }

  const tokenHash = hashOnboardingToken(trimmedToken);
  const scope = await scopeOfOnboardingToken(tokenHash, database);

  return scope.run(async (tx) => {
    const [link] = await tx
      .select({
        expectedName: patientOnboardingLinks.expectedName,
        expiresAt: patientOnboardingLinks.expiresAt,
        usedAt: patientOnboardingLinks.usedAt,
      })
      .from(patientOnboardingLinks)
      .where(eq(patientOnboardingLinks.tokenHash, tokenHash))
      .limit(1);

    if (link === undefined) {
      throw new OnboardingLinkInvalidError("NOT_FOUND");
    }

    if (link.usedAt !== null) {
      throw new OnboardingLinkInvalidError("USED");
    }

    if (link.expiresAt.getTime() <= Date.now()) {
      throw new OnboardingLinkInvalidError("EXPIRED");
    }

    return {
      valid: true,
      clinicName: await loadClinicDisplayName(tx, scope.clinicId),
      expectedName: link.expectedName,
      expiresAt: link.expiresAt,
    };
  });
}

/**
 * Atomically consumes a single-use onboarding token in the clinic that issued it, creating a new
 * patient of that clinic (or safely linking to an existing patient of that clinic on CPF/CNS
 * match without overwriting or exposing existing data), burning the token, and recording a fail-closed `ONBOARDING_LINK_COMPLETED` audit event.
 *
 * `reportedAllergies` becomes a pending `patient_allergy_reports` row, which a doctor later
 * confirms or dismisses: always for a new patient, and for a matched one only when the match is
 * complete (the link's own patient, or CPF/CNS plus birth date on an anonymous link). Knowing a
 * CPF must not be enough to put alerts on someone else's prescriptions. The audit metadata says
 * whether one was reported and attached (`hasReportedAllergies`, `allergyReportAttached`), never
 * the text, so reception can follow up a withheld report.
 */
export async function submitOnboardingRegistration(
  rawToken: string,
  rawInput: unknown,
  clientMeta?: RequestClientMetadata,
  database?: AppDatabase,
): Promise<OnboardingSubmissionResult> {
  const trimmedToken = rawToken.trim();
  if (trimmedToken.length === 0) {
    throw new OnboardingLinkInvalidError("NOT_FOUND");
  }

  const { patient: parsedPatient, reportedAllergies } = parseOnboardingRegistrationInput(rawInput);
  const tokenHash = hashOnboardingToken(trimmedToken);
  const scope = await scopeOfOnboardingToken(tokenHash, database);

  return scope.run(async (tx) => {
    const [link] = await tx
      .select()
      .from(patientOnboardingLinks)
      .where(eq(patientOnboardingLinks.tokenHash, tokenHash))
      .for("update")
      .limit(1);

    if (link === undefined) {
      throw new OnboardingLinkInvalidError("NOT_FOUND");
    }

    if (link.usedAt !== null) {
      throw new OnboardingLinkInvalidError("USED");
    }

    const now = new Date();
    if (link.expiresAt.getTime() <= now.getTime()) {
      throw new OnboardingLinkInvalidError("EXPIRED");
    }

    let existing: { readonly id: string; readonly birthDate: string } | undefined;

    if (parsedPatient.cpf !== undefined && parsedPatient.cpf !== null) {
      [existing] = await tx
        .select({ id: patients.id, birthDate: patients.birthDate })
        .from(patients)
        .where(eq(patients.cpf, parsedPatient.cpf))
        .limit(1);
    }

    if (existing === undefined && parsedPatient.cns !== undefined && parsedPatient.cns !== null) {
      [existing] = await tx
        .select({ id: patients.id, birthDate: patients.birthDate })
        .from(patients)
        .where(eq(patients.cns, parsedPatient.cns))
        .limit(1);
    }

    if (existing !== undefined) {
      const existingPatientId = existing.id;
      const isCompleteMatch =
        link.patientId !== null
          ? link.patientId === existingPatientId
          : existing.birthDate === parsedPatient.birthDate;
      const attachReport = reportedAllergies !== null && isCompleteMatch;
      await tx
        .update(patientOnboardingLinks)
        .set({
          usedAt: now,
          patientId: existingPatientId,
        })
        .where(eq(patientOnboardingLinks.id, link.id));

      if (attachReport) {
        await recordOnboardingAllergyReport(tx, {
          patientId: existingPatientId,
          onboardingLinkId: link.id,
          reportedText: reportedAllergies,
          reportedAt: now,
        });
      }

      await recordAuditEvent(tx, {
        actorId: null,
        actorRole: "PATIENT_PUBLIC",
        action: "ONBOARDING_LINK_COMPLETED",
        resourceType: "patient_onboarding_link",
        resourceId: link.id,
        patientId: existingPatientId,
        ipAddress: clientMeta?.ipAddress ?? null,
        userAgent: clientMeta?.userAgent ?? null,
        metadata: {
          matchedExistingPatient: true,
          createdByUserId: link.createdByUserId,
          hasReportedAllergies: reportedAllergies !== null,
          allergyReportAttached: attachReport,
        },
      });

      return {
        status: "EXISTING_PATIENT",
        patientId: null,
        message: ONBOARDING_EXISTING_PATIENT_MESSAGE_PT_BR,
      };
    }

    if (link.createdByUserId === null) {
      throw new Error("Onboarding link is missing createdByUserId required to create patient");
    }

    const patientId = generateUuidV7();
    const [createdPatient] = await tx
      .insert(patients)
      .values({
        id: patientId,
        cpf: parsedPatient.cpf ?? null,
        cns: parsedPatient.cns ?? null,
        fullName: parsedPatient.fullName,
        socialName: parsedPatient.socialName ?? null,
        birthDate: parsedPatient.birthDate,
        biologicalSex: parsedPatient.biologicalSex,
        genderIdentity: parsedPatient.genderIdentity ?? null,
        raceColor: parsedPatient.raceColor,
        motherName: parsedPatient.motherNameUnknown ? null : (parsedPatient.motherName ?? null),
        nationalityCode: parsedPatient.nationalityCode,
        maritalStatus: parsedPatient.maritalStatus ?? null,
        occupation: parsedPatient.occupation ?? null,
        phone: parsedPatient.phone,
        phoneIsWhatsapp: parsedPatient.phoneIsWhatsapp,
        email: parsedPatient.email ?? null,
        addressCep: parsedPatient.addressCep ?? null,
        addressStreet: parsedPatient.addressStreet ?? null,
        addressNumber: parsedPatient.addressNumber ?? null,
        addressComplement: parsedPatient.addressComplement ?? null,
        addressNeighborhood: parsedPatient.addressNeighborhood ?? null,
        addressCity: parsedPatient.addressCity ?? null,
        addressIbgeCode: parsedPatient.addressIbgeCode ?? null,
        addressUf: parsedPatient.addressUf,
        guardianName: parsedPatient.guardianName ?? null,
        guardianCpf: parsedPatient.guardianCpf ?? null,
        guardianRelationship: parsedPatient.guardianRelationship ?? null,
        emergencyContactName: parsedPatient.emergencyContactName ?? null,
        emergencyContactPhone: parsedPatient.emergencyContactPhone ?? null,
        createdBy: link.createdByUserId,
      })
      .returning({
        id: patients.id,
        cpf: patients.cpf,
        cns: patients.cns,
      });

    if (createdPatient === undefined) {
      throw new Error("Patient insert returned no row during onboarding");
    }

    await tx
      .update(patientOnboardingLinks)
      .set({
        usedAt: now,
        patientId: createdPatient.id,
      })
      .where(eq(patientOnboardingLinks.id, link.id));

    if (reportedAllergies !== null) {
      await recordOnboardingAllergyReport(tx, {
        patientId: createdPatient.id,
        onboardingLinkId: link.id,
        reportedText: reportedAllergies,
        reportedAt: now,
      });
    }

    await recordAuditEvent(tx, {
      actorId: null,
      actorRole: "PATIENT_PUBLIC",
      action: "ONBOARDING_LINK_COMPLETED",
      resourceType: "patient_onboarding_link",
      resourceId: link.id,
      patientId: createdPatient.id,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        matchedExistingPatient: false,
        createdByUserId: link.createdByUserId,
        hasCpf: createdPatient.cpf !== null,
        hasCns: createdPatient.cns !== null,
        hasReportedAllergies: reportedAllergies !== null,
      },
    });

    return {
      status: "CREATED",
      patientId: createdPatient.id,
      message: ONBOARDING_CREATED_PATIENT_MESSAGE_PT_BR,
    };
  });
}
