import { eq } from "drizzle-orm";
import { z } from "zod";
import { parseClinicId } from "@/db/clinic-id";
import type { ClinicId } from "@/db/clinic-id";
import { extractPgErrorCode } from "@/db/pg-error";
import { clinics } from "@/db/schema";
import type { Clinic } from "@/db/schema";
import type { TenantScope } from "@/db/tenant-scope";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { assertAuthorized, AuthorizationError } from "@/lib/auth/rbac";
import { hasRole } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { BRAZILIAN_UFS } from "@/lib/patients/patient-schemas";
import { formatCnpj, isValidCnpj } from "@/lib/validators/br";

const UNIQUE_VIOLATION = "23505";
const EMAIL_CHECK_SCHEMA = z.string().email().max(160);

/** Trimmed text; empty, null or absent becomes `null`. */
function optionalText(maxLength: number, maxMessage: string) {
  return z
    .string()
    .transform((value) => value.trim())
    .pipe(z.string().max(maxLength, maxMessage))
    .transform((value) => (value.length === 0 ? null : value))
    .nullable()
    .optional()
    .transform((value) => value ?? null);
}

const optionalEmail = z
  .string()
  .transform((value) => value.trim())
  .refine((value) => value.length === 0 || EMAIL_CHECK_SCHEMA.safeParse(value).success, {
    message: "Informe um e-mail válido.",
  })
  .transform((value) => (value.length === 0 ? null : value))
  .nullable()
  .optional()
  .transform((value) => value ?? null);

const optionalCep = z
  .string()
  .transform((value) => value.replace(/\D/g, ""))
  .refine((value) => value.length === 0 || value.length === 8, {
    message: "CEP deve ter 8 dígitos.",
  })
  .transform((value) => (value.length === 0 ? null : value))
  .nullable()
  .optional()
  .transform((value) => value ?? null);

/** A CNPJ with valid check digits, stored as `00.000.000/0000-00`; empty becomes `null`. */
const optionalCnpj = z
  .string()
  .transform((value) => value.trim())
  .refine((value) => value.length === 0 || isValidCnpj(value), { message: "CNPJ inválido." })
  .transform((value) => (value.length === 0 ? null : formatCnpj(value)))
  .nullable()
  .optional()
  .transform((value) => value ?? null);

/** The 7-digit CNES of the establishment; empty becomes `null`. */
const optionalCnes = z
  .string()
  .transform((value) => value.trim())
  .refine((value) => value.length === 0 || /^\d{7}$/.test(value), {
    message: "O CNES deve ter 7 dígitos.",
  })
  .transform((value) => (value.length === 0 ? null : value))
  .nullable()
  .optional()
  .transform((value) => value ?? null);

const ufSet: ReadonlySet<string> = new Set(BRAZILIAN_UFS);

const optionalUf = z
  .string()
  .transform((value) => value.trim().toUpperCase())
  .refine((value) => value.length === 0 || ufSet.has(value), { message: "Informe uma UF válida." })
  .transform((value) => (value.length === 0 ? null : value))
  .nullable()
  .optional()
  .transform((value) => value ?? null);

export const updateClinicSettingsSchema = z.object({
  displayName: z
    .string()
    .trim()
    .min(2, "Informe o nome da clínica (mínimo 2 caracteres).")
    .max(160, "Nome da clínica muito longo."),
  legalName: z
    .string()
    .trim()
    .min(2, "Informe a razão social da clínica (mínimo 2 caracteres).")
    .max(200, "Razão social muito longa."),
  cnpj: optionalCnpj,
  cnes: optionalCnes,
  addressStreet: z
    .string()
    .trim()
    .min(2, "Informe o logradouro da clínica.")
    .max(500, "Endereço muito longo."),
  addressNumber: optionalText(20, "Número muito longo."),
  addressComplement: optionalText(120, "Complemento muito longo."),
  addressNeighborhood: optionalText(120, "Bairro muito longo."),
  addressCep: optionalCep,
  addressUf: optionalUf,
  city: z.string().trim().min(2, "Informe a cidade da clínica.").max(120, "Cidade muito longa."),
  phone: optionalText(40, "Telefone muito longo."),
  email: optionalEmail,
  /** Encarregado (DPO) of the privacy notice; all empty, the notice names the clinic's contact. */
  dpoName: optionalText(160, "Nome do encarregado muito longo."),
  dpoEmail: optionalEmail,
  dpoPhone: optionalText(40, "Telefone do encarregado muito longo."),
  verificationPrefix: z
    .string()
    .trim()
    .transform((value) => value.toUpperCase())
    .pipe(z.string().regex(/^[A-Z]{2,4}$/, "O prefixo de verificação deve ter de 2 a 4 letras.")),
  /** Reception may record pre-triage (docs/03, spec 03 D3). Omitted, the saved value stays. */
  receptionPreTriageEnabled: z.boolean().optional(),
  /** Waiting-room TV may display patient full names (LGPD opt-in). Omitted, the saved value stays. */
  tvShowFullNamesEnabled: z.boolean().optional(),
  /** Browser speech recognition dictation in clinical screens (LGPD opt-in). Omitted, the saved value stays. */
  voiceDictationEnabled: z.boolean().optional(),
});

export type UpdateClinicSettingsInput = z.input<typeof updateClinicSettingsSchema>;

/** The clinic's own legal and contact data, as edited in Configurações. */
export interface ClinicSettings {
  readonly clinicId: ClinicId;
  /** Public slug: the clinic's privacy notice is at `/privacidade/<slug>`. */
  readonly slug: string;
  readonly displayName: string;
  readonly legalName: string;
  readonly cnpj: string | null;
  readonly cnes: string | null;
  readonly addressStreet: string | null;
  readonly addressNumber: string | null;
  readonly addressComplement: string | null;
  readonly addressNeighborhood: string | null;
  readonly addressCep: string | null;
  readonly addressUf: string | null;
  readonly city: string | null;
  readonly phone: string | null;
  readonly email: string | null;
  readonly dpoName: string | null;
  readonly dpoEmail: string | null;
  readonly dpoPhone: string | null;
  readonly verificationPrefix: string;
  readonly receptionPreTriageEnabled: boolean;
  readonly tvShowFullNamesEnabled: boolean;
  readonly voiceDictationEnabled: boolean;
  readonly updatedAt: Date;
}

export class ClinicSettingsConflictError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "VERIFICATION_PREFIX_TAKEN" as const;
  public readonly userMessagePtBr =
    "Este prefixo de verificação já é usado por outra clínica. Escolha outro.";

  constructor() {
    super("Verification prefix already taken by another clinic");
    this.name = "ClinicSettingsConflictError";
  }
}

function toClinicSettings(row: Clinic): ClinicSettings {
  return {
    clinicId: parseClinicId(row.id),
    slug: row.slug,
    displayName: row.displayName,
    legalName: row.legalName,
    cnpj: row.cnpj,
    cnes: row.cnes,
    addressStreet: row.addressStreet,
    addressNumber: row.addressNumber,
    addressComplement: row.addressComplement,
    addressNeighborhood: row.addressNeighborhood,
    addressCep: row.addressCep,
    addressUf: row.addressUf,
    city: row.city,
    phone: row.phone,
    email: row.email,
    dpoName: row.dpoName,
    dpoEmail: row.dpoEmail,
    dpoPhone: row.dpoPhone,
    verificationPrefix: row.verificationPrefix,
    receptionPreTriageEnabled: row.receptionPreTriageEnabled,
    tvShowFullNamesEnabled: row.tvShowFullNamesEnabled,
    voiceDictationEnabled: row.voiceDictationEnabled,
    updatedAt: row.updatedAt,
  };
}

function resolveActorRole(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

function assertCanReadClinicSettings(actor: AuthActor): void {
  const allowed =
    actor.isActive !== false && (hasRole(actor, "ADMIN") || hasRole(actor, "SECRETARY"));
  if (!allowed) {
    throw new AuthorizationError({
      actorId: actor.userId,
      resource: "clinic_config",
      action: "read",
      message: `Actor ${actor.userId} is not authorized to read clinic settings`,
      userMessagePtBr: "Acesso negado às configurações da clínica.",
    });
  }
}

/** The clinic's settings. `ADMIN` reads to edit them; `SECRETARY` reads them. */
export async function getClinicSettings(
  scope: TenantScope,
  actor: AuthActor,
): Promise<ClinicSettings> {
  assertCanReadClinicSettings(actor);
  return scope.run(async (tx) => {
    const [row] = await tx.select().from(clinics).where(eq(clinics.id, scope.clinicId)).limit(1);
    if (row === undefined) {
      throw new Error("The clinic of the current scope does not exist");
    }
    return toClinicSettings(row);
  });
}

/**
 * Saves the clinic's legal and contact data and its verification prefix, with a fail-closed
 * `CLINIC_SETTINGS_UPDATED` audit event in the same transaction. Strictly `ADMIN`-only. Issued
 * PDFs are stored once, so only documents issued from now on carry the new data.
 */
export async function updateClinicSettings(
  scope: TenantScope,
  actor: AuthActor,
  input: UpdateClinicSettingsInput,
  clientMeta: RequestClientMetadata,
): Promise<ClinicSettings> {
  try {
    assertAuthorized(actor, "clinic_config", "update");
  } catch (error: unknown) {
    if (error instanceof AuthorizationError) {
      await scope.run((tx) =>
        recordAuditEvent(tx, {
          actorId: actor.userId,
          actorRole: resolveActorRole(actor),
          action: "ACCESS_DENIED",
          resourceType: "clinic_settings",
          resourceId: null,
          patientId: null,
          ipAddress: clientMeta.ipAddress,
          userAgent: clientMeta.userAgent,
          metadata: { reason: "Denied clinic settings update" },
        }),
      );
    }
    throw error;
  }

  const parsed = updateClinicSettingsSchema.parse(input);

  try {
    return await scope.run(async (tx) => {
      const [previous] = await tx
        .select({
          tvShowFullNamesEnabled: clinics.tvShowFullNamesEnabled,
          voiceDictationEnabled: clinics.voiceDictationEnabled,
        })
        .from(clinics)
        .where(eq(clinics.id, scope.clinicId))
        .for("update")
        .limit(1);
      if (previous === undefined) {
        throw new Error("The clinic of the current scope does not exist");
      }

      const [saved] = await tx
        .update(clinics)
        .set({ ...parsed, updatedAt: new Date() })
        .where(eq(clinics.id, scope.clinicId))
        .returning();
      if (saved === undefined) {
        throw new Error("The clinic of the current scope does not exist");
      }

      const optionalFields = [
        "cnpj",
        "cnes",
        "addressNumber",
        "addressComplement",
        "addressNeighborhood",
        "addressCep",
        "addressUf",
        "phone",
        "email",
        "dpoName",
        "dpoEmail",
        "dpoPhone",
      ] as const;
      const privacyFlags = {
        tvShowFullNamesEnabled: saved.tvShowFullNamesEnabled,
        voiceDictationEnabled: saved.voiceDictationEnabled,
      };
      const privacyFlagChanges: Record<string, { readonly from: boolean; readonly to: boolean }> =
        {};
      if (previous.tvShowFullNamesEnabled !== saved.tvShowFullNamesEnabled) {
        privacyFlagChanges.tvShowFullNamesEnabled = {
          from: previous.tvShowFullNamesEnabled,
          to: saved.tvShowFullNamesEnabled,
        };
      }
      if (previous.voiceDictationEnabled !== saved.voiceDictationEnabled) {
        privacyFlagChanges.voiceDictationEnabled = {
          from: previous.voiceDictationEnabled,
          to: saved.voiceDictationEnabled,
        };
      }
      await recordAuditEvent(tx, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "CLINIC_SETTINGS_UPDATED",
        resourceType: "clinic_settings",
        resourceId: scope.clinicId,
        patientId: null,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: {
          updatedFields: [
            "displayName",
            "legalName",
            "addressStreet",
            "city",
            "verificationPrefix",
            ...optionalFields.filter((field) => parsed[field] !== null),
            ...(parsed.receptionPreTriageEnabled === undefined
              ? []
              : ["receptionPreTriageEnabled"]),
            ...(parsed.tvShowFullNamesEnabled === undefined ? [] : ["tvShowFullNamesEnabled"]),
            ...(parsed.voiceDictationEnabled === undefined ? [] : ["voiceDictationEnabled"]),
          ],
          privacyFlags,
          ...(Object.keys(privacyFlagChanges).length > 0 ? { privacyFlagChanges } : {}),
        },
      });

      return toClinicSettings(saved);
    });
  } catch (error: unknown) {
    if (extractPgErrorCode(error) === UNIQUE_VIOLATION) {
      throw new ClinicSettingsConflictError();
    }
    throw error;
  }
}
