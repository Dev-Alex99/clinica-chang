import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import type { AppDatabase } from "@/db";
import { clinicSettings } from "@/db/schema";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import type { DbOrTx } from "@/lib/audit/audit-service";
import { assertAuthorized, AuthorizationError } from "@/lib/auth/rbac";
import { hasRole } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { getClinicProfile } from "@/lib/env";

export const CLINIC_SETTINGS_DEFAULT_ID = "default" as const;

const EMAIL_CHECK_SCHEMA = z.string().email().max(160);

function optionalNullableText(maxLength: number, maxMessage: string) {
  return z
    .string()
    .transform((value) => value.trim())
    .pipe(z.string().max(maxLength, maxMessage))
    .transform((value) => (value.length === 0 ? null : value))
    .nullable()
    .optional()
    .transform((value) => value ?? null);
}

const optionalNullableEmail = z
  .string()
  .transform((value) => value.trim())
  .refine(
    (value) => value.length === 0 || EMAIL_CHECK_SCHEMA.safeParse(value).success,
    { message: "Informe um e-mail válido." },
  )
  .transform((value) => (value.length === 0 ? null : value))
  .nullable()
  .optional()
  .transform((value) => value ?? null);

export const updateClinicSettingsSchema = z.object({
  clinicName: z
    .string()
    .trim()
    .min(2, "Informe o nome da clínica (mínimo 2 caracteres).")
    .max(160, "Nome da clínica muito longo."),
  address: z
    .string()
    .trim()
    .min(5, "Informe o endereço completo da clínica.")
    .max(500, "Endereço muito longo."),
  city: z
    .string()
    .trim()
    .min(2, "Informe a cidade/UF da clínica.")
    .max(120, "Cidade muito longa."),
  phone: optionalNullableText(40, "Telefone muito longo."),
  email: optionalNullableEmail,
  cnpj: optionalNullableText(32, "CNPJ muito longo."),
  cnes: optionalNullableText(32, "CNES muito longo."),
});

export type UpdateClinicSettingsInput = z.input<typeof updateClinicSettingsSchema>;

export interface EffectiveClinicSettings {
  readonly id: typeof CLINIC_SETTINGS_DEFAULT_ID;
  readonly clinicName: string;
  readonly address: string;
  readonly city: string;
  readonly phone: string | null;
  readonly email: string | null;
  readonly cnpj: string | null;
  readonly cnes: string | null;
  readonly updatedAt: Date | null;
  readonly updatedByUserId: string | null;
  readonly source: "database" | "env_default";
}

function resolveActorRole(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

function assertCanReadClinicSettings(actor: AuthActor): void {
  const allowed =
    actor.isActive !== false &&
    (hasRole(actor, "ADMIN") || hasRole(actor, "SECRETARY"));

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

/**
 * Returns the effective clinic profile, merging the persisted `clinic_settings`
 * row (`id = 'default'`) over `getClinicProfile()` environment defaults.
 * Allowed for `ADMIN` and read-only for `SECRETARY`.
 */
export async function getClinicSettings(
  actor: AuthActor,
  db: DbOrTx = getDb(),
): Promise<EffectiveClinicSettings> {
  assertCanReadClinicSettings(actor);

  const defaults = getClinicProfile();
  const [row] = await db
    .select({
      id: clinicSettings.id,
      clinicName: clinicSettings.clinicName,
      address: clinicSettings.address,
      city: clinicSettings.city,
      phone: clinicSettings.phone,
      email: clinicSettings.email,
      cnpj: clinicSettings.cnpj,
      cnes: clinicSettings.cnes,
      updatedAt: clinicSettings.updatedAt,
      updatedByUserId: clinicSettings.updatedByUserId,
    })
    .from(clinicSettings)
    .where(eq(clinicSettings.id, CLINIC_SETTINGS_DEFAULT_ID))
    .limit(1);

  if (row !== undefined) {
    return {
      id: CLINIC_SETTINGS_DEFAULT_ID,
      clinicName: row.clinicName,
      address: row.address,
      city: row.city,
      phone: row.phone,
      email: row.email,
      cnpj: row.cnpj,
      cnes: row.cnes,
      updatedAt: row.updatedAt,
      updatedByUserId: row.updatedByUserId,
      source: "database",
    };
  }

  return {
    id: CLINIC_SETTINGS_DEFAULT_ID,
    clinicName: defaults.name,
    address: defaults.address,
    city: defaults.city,
    phone: defaults.phone ?? null,
    email: defaults.email ?? null,
    cnpj: defaults.cnpj,
    cnes: defaults.cnes ?? null,
    updatedAt: null,
    updatedByUserId: null,
    source: "env_default",
  };
}

/**
 * Upserts the `clinic_settings` singleton row (`id = 'default'`) and writes a
 * fail-closed `CLINIC_SETTINGS_UPDATED` audit log inside a single transaction.
 * Strictly `ADMIN`-only.
 */
export async function updateClinicSettings(
  actor: AuthActor,
  input: UpdateClinicSettingsInput,
  clientMeta: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<EffectiveClinicSettings> {
  try {
    assertAuthorized(actor, "clinic_config", "update");
  } catch (error: unknown) {
    if (error instanceof AuthorizationError) {
      await recordAuditEvent(db, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "ACCESS_DENIED",
        resourceType: "clinic_settings",
        resourceId: null,
        patientId: null,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: { reason: "Denied clinic settings update" },
      });
    }
    throw error;
  }

  const parsed = updateClinicSettingsSchema.parse(input);

  return db.transaction(async (tx) => {
    const now = new Date();
    const [saved] = await tx
      .insert(clinicSettings)
      .values({
        id: CLINIC_SETTINGS_DEFAULT_ID,
        clinicName: parsed.clinicName,
        address: parsed.address,
        city: parsed.city,
        phone: parsed.phone,
        email: parsed.email,
        cnpj: parsed.cnpj,
        cnes: parsed.cnes,
        updatedByUserId: actor.userId,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: clinicSettings.id,
        set: {
          clinicName: parsed.clinicName,
          address: parsed.address,
          city: parsed.city,
          phone: parsed.phone,
          email: parsed.email,
          cnpj: parsed.cnpj,
          cnes: parsed.cnes,
          updatedByUserId: actor.userId,
          updatedAt: now,
        },
      })
      .returning({
        id: clinicSettings.id,
        clinicName: clinicSettings.clinicName,
        address: clinicSettings.address,
        city: clinicSettings.city,
        phone: clinicSettings.phone,
        email: clinicSettings.email,
        cnpj: clinicSettings.cnpj,
        cnes: clinicSettings.cnes,
        updatedAt: clinicSettings.updatedAt,
        updatedByUserId: clinicSettings.updatedByUserId,
      });

    if (saved === undefined) {
      throw new Error("Clinic settings upsert returned no row");
    }

    const populatedOptionalFields: string[] = [];
    if (parsed.phone !== null) populatedOptionalFields.push("phone");
    if (parsed.email !== null) populatedOptionalFields.push("email");
    if (parsed.cnpj !== null) populatedOptionalFields.push("cnpj");
    if (parsed.cnes !== null) populatedOptionalFields.push("cnes");

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "CLINIC_SETTINGS_UPDATED",
      resourceType: "clinic_settings",
      resourceId: null,
      patientId: null,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: {
        settingsId: CLINIC_SETTINGS_DEFAULT_ID,
        updatedFields: ["clinicName", "address", "city", ...populatedOptionalFields],
      },
    });

    return {
      id: CLINIC_SETTINGS_DEFAULT_ID,
      clinicName: saved.clinicName,
      address: saved.address,
      city: saved.city,
      phone: saved.phone,
      email: saved.email,
      cnpj: saved.cnpj,
      cnes: saved.cnes,
      updatedAt: saved.updatedAt,
      updatedByUserId: saved.updatedByUserId,
      source: "database",
    };
  });
}
