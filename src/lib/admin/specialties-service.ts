import { and, eq, ilike, ne, or } from "drizzle-orm";
import { lockClinicCatalog } from "@/db/row-locks";
import { z } from "zod";
import { professionalSpecialties, specialties } from "@/db/schema";
import type { Specialty } from "@/db/schema";
import type { RecordDomain } from "@/db/schema/enums";
import type { TenantScope } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { payloadSchemaKeyFor } from "@/lib/clinical/specialty-form-key";
import {
  AdminResourceInUseError,
  authorizeClinicConfigChange,
  isPgForeignKeyViolation,
  isPgUniqueViolation,
  resolveActorRole,
  SpecialtyAlreadyExistsError,
  SpecialtyNotFoundError,
} from "./clinic-catalog-errors";
import type { DeletedAdminResource } from "./clinic-catalog-errors";
import { createSpecialtySchema, updateSpecialtySchema } from "./specialty-schemas";
import type { CreateSpecialtyInput, UpdateSpecialtyInput } from "./specialty-schemas";

const SPECIALTY_ID_SCHEMA = z.string().uuid("ID da especialidade inválido.");

function generateSpecialtyCode(name: string, explicitCode?: string): string {
  if (explicitCode !== undefined && explicitCode.trim().length > 0) {
    return explicitCode.trim().toUpperCase().slice(0, 40);
  }
  const normalized = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

  const prefix = normalized.length > 0 ? normalized.slice(0, 32) : "ESPECIALIDADE";
  const suffix = generateUuidV7().replace(/-/g, "").slice(-6).toUpperCase();
  return `${prefix}_${suffix}`.slice(0, 40);
}

/**
 * Creates a specialty in the clinic. Name and code are unique within the clinic (409), not
 * across clinics. Fail-closed `SPECIALTY_CREATED` audit. Strictly `ADMIN`-only.
 */
export async function createSpecialty(
  scope: TenantScope,
  actor: AuthActor,
  input: CreateSpecialtyInput,
  clientMeta: RequestClientMetadata,
): Promise<Specialty> {
  await authorizeClinicConfigChange(
    scope,
    actor,
    "create",
    clientMeta,
    "Denied specialty creation on clinic_config",
  );
  const parsed = createSpecialtySchema.parse(input);
  const specialtyCode = generateSpecialtyCode(parsed.name, parsed.code);
  const recordDomain: RecordDomain =
    parsed.recordDomain ?? (parsed.requiresCouncilType === "CRP" ? "PSYCHOLOGY" : "MEDICAL");

  try {
    return await scope.run(async (tx) => {
      await lockClinicCatalog(tx, "specialties");
      const existing = await tx
        .select({ id: specialties.id })
        .from(specialties)
        .where(or(ilike(specialties.namePt, parsed.name), eq(specialties.code, specialtyCode)))
        .limit(1);
      if (existing.length > 0) {
        throw new SpecialtyAlreadyExistsError(parsed.name);
      }

      const [created] = await tx
        .insert(specialties)
        .values({
          id: generateUuidV7(),
          code: specialtyCode,
          namePt: parsed.name,
          recordDomain,
          payloadSchemaKey: payloadSchemaKeyFor(recordDomain, parsed.formKey),
          defaultDurationMin: parsed.defaultDurationMinutes,
          defaultFollowUpDays: parsed.defaultFollowUpDays,
          isActive: true,
        })
        .returning();
      if (created === undefined) {
        throw new Error("Specialty insert returned no row");
      }

      await recordAuditEvent(tx, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "SPECIALTY_CREATED",
        resourceType: "clinic_config",
        resourceId: created.id,
        patientId: null,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: {
          specialtyCode: created.code,
          recordDomain: created.recordDomain,
          payloadSchemaKey: created.payloadSchemaKey,
          defaultDurationMin: created.defaultDurationMin,
          defaultFollowUpDays: created.defaultFollowUpDays,
        },
      });

      return created;
    });
  } catch (error: unknown) {
    if (error instanceof SpecialtyAlreadyExistsError) {
      throw error;
    }
    if (isPgUniqueViolation(error)) {
      throw new SpecialtyAlreadyExistsError(parsed.name);
    }
    throw error;
  }
}

/**
 * Updates one of the clinic's specialties (`name`, `defaultDurationMinutes`, `defaultFollowUpDays`, `isActive`,
 * `recordDomain`, `formKey`) with duplicate protection within the clinic (409) and fail-closed
 * `SPECIALTY_UPDATED` audit. Strictly `ADMIN`-only. A specialty of another clinic is not found.
 */
export async function updateSpecialty(
  scope: TenantScope,
  actor: AuthActor,
  specialtyId: string,
  input: UpdateSpecialtyInput,
  clientMeta: RequestClientMetadata,
): Promise<Specialty> {
  await authorizeClinicConfigChange(
    scope,
    actor,
    "update",
    clientMeta,
    "Denied specialty update on clinic_config",
  );
  const validSpecialtyId = SPECIALTY_ID_SCHEMA.parse(specialtyId);
  const parsed = updateSpecialtySchema.parse(input);

  try {
    return await scope.run(async (tx) => {
      await lockClinicCatalog(tx, "specialties");
      const [existing] = await tx
        .select()
        .from(specialties)
        .where(eq(specialties.id, validSpecialtyId))
        .limit(1);
      if (existing === undefined) {
        throw new SpecialtyNotFoundError(validSpecialtyId);
      }

      if (parsed.name !== undefined) {
        const duplicate = await tx
          .select({ id: specialties.id })
          .from(specialties)
          .where(and(ne(specialties.id, validSpecialtyId), ilike(specialties.namePt, parsed.name)))
          .limit(1);
        if (duplicate.length > 0) {
          throw new SpecialtyAlreadyExistsError(parsed.name);
        }
      }

      const updateValues: {
        updatedAt: Date;
        namePt?: string;
        defaultDurationMin?: number;
        defaultFollowUpDays?: number | null;
        isActive?: boolean;
        recordDomain?: RecordDomain;
        payloadSchemaKey?: string;
      } = { updatedAt: new Date() };
      const updatedFields: string[] = [];
      if (parsed.name !== undefined) {
        updateValues.namePt = parsed.name;
        updatedFields.push("name");
      }
      if (parsed.defaultDurationMinutes !== undefined) {
        updateValues.defaultDurationMin = parsed.defaultDurationMinutes;
        updatedFields.push("defaultDurationMinutes");
      }
      if (parsed.defaultFollowUpDays !== undefined) {
        updateValues.defaultFollowUpDays = parsed.defaultFollowUpDays;
        updatedFields.push("defaultFollowUpDays");
      }
      if (parsed.isActive !== undefined) {
        updateValues.isActive = parsed.isActive;
        updatedFields.push("isActive");
      }
      if (parsed.recordDomain !== undefined) {
        updateValues.recordDomain = parsed.recordDomain;
        updatedFields.push("recordDomain");
      }
      if (parsed.recordDomain !== undefined || parsed.formKey !== undefined) {
        updateValues.payloadSchemaKey = payloadSchemaKeyFor(
          parsed.recordDomain ?? existing.recordDomain,
          parsed.formKey,
          existing.payloadSchemaKey,
        );
        updatedFields.push("payloadSchemaKey");
      }

      const [updated] = await tx
        .update(specialties)
        .set(updateValues)
        .where(eq(specialties.id, validSpecialtyId))
        .returning();
      if (updated === undefined) {
        throw new SpecialtyNotFoundError(validSpecialtyId);
      }

      await recordAuditEvent(tx, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "SPECIALTY_UPDATED",
        resourceType: "clinic_config",
        resourceId: updated.id,
        patientId: null,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: {
          specialtyCode: updated.code,
          updatedFields,
          isActive: updated.isActive,
          defaultDurationMin: updated.defaultDurationMin,
          defaultFollowUpDays: updated.defaultFollowUpDays,
          recordDomain: updated.recordDomain,
          payloadSchemaKey: updated.payloadSchemaKey,
        },
      });

      return updated;
    });
  } catch (error: unknown) {
    if (error instanceof SpecialtyNotFoundError || error instanceof SpecialtyAlreadyExistsError) {
      throw error;
    }
    if (isPgUniqueViolation(error)) {
      throw new SpecialtyAlreadyExistsError(parsed.name ?? validSpecialtyId);
    }
    throw error;
  }
}

/**
 * Deletes an unused specialty of the clinic with fail-closed `SPECIALTY_DELETED` audit. Links to
 * professionals (ON DELETE CASCADE) are checked first; appointments, encounters, schedules or
 * records raise PostgreSQL 23503. Either way `AdminResourceInUseError` (409). `ADMIN`-only.
 */
export async function deleteSpecialty(
  scope: TenantScope,
  actor: AuthActor,
  specialtyId: string,
  clientMeta: RequestClientMetadata,
): Promise<DeletedAdminResource> {
  await authorizeClinicConfigChange(
    scope,
    actor,
    "delete",
    clientMeta,
    "Denied specialty deletion on clinic_config",
  );
  const validSpecialtyId = SPECIALTY_ID_SCHEMA.parse(specialtyId);

  try {
    return await scope.run(async (tx) => {
      const [existing] = await tx
        .select({ id: specialties.id })
        .from(specialties)
        .where(eq(specialties.id, validSpecialtyId))
        .limit(1);
      if (existing === undefined) {
        throw new SpecialtyNotFoundError(validSpecialtyId);
      }

      const linkedProfessional = await tx
        .select({ professionalId: professionalSpecialties.professionalId })
        .from(professionalSpecialties)
        .where(eq(professionalSpecialties.specialtyId, validSpecialtyId))
        .limit(1);
      if (linkedProfessional.length > 0) {
        throw new AdminResourceInUseError("specialty", validSpecialtyId);
      }

      const [deleted] = await tx
        .delete(specialties)
        .where(eq(specialties.id, validSpecialtyId))
        .returning({ id: specialties.id, code: specialties.code, namePt: specialties.namePt });
      if (deleted === undefined) {
        throw new SpecialtyNotFoundError(validSpecialtyId);
      }

      await recordAuditEvent(tx, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "SPECIALTY_DELETED",
        resourceType: "clinic_config",
        resourceId: deleted.id,
        patientId: null,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: { specialtyCode: deleted.code },
      });

      return deleted;
    });
  } catch (error: unknown) {
    if (error instanceof SpecialtyNotFoundError || error instanceof AdminResourceInUseError) {
      throw error;
    }
    if (isPgForeignKeyViolation(error)) {
      throw new AdminResourceInUseError("specialty", validSpecialtyId);
    }
    throw error;
  }
}
