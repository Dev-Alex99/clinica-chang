import { and, asc, eq } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { z } from "zod";
import { clinicalTemplates } from "@/db/schema";
import type { ClinicalTemplate } from "@/db/schema";
import { CLINICAL_TEMPLATE_CATEGORIES } from "@/db/schema/enums";
import { generateUuidV7 } from "@/db/uuid";
import type { TenantScope } from "@/db/tenant-scope";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { AuthorizationError } from "@/lib/auth/rbac";
import { hasActiveCouncil, hasRole } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";

export const clinicalTemplateCategorySchema = z.enum(CLINICAL_TEMPLATE_CATEGORIES);

export const listTemplatesFilterSchema = z.object({
  category: clinicalTemplateCategorySchema.optional(),
});

export type ListTemplatesFilter = z.input<typeof listTemplatesFilterSchema>;

export const createClinicalTemplateSchema = z.object({
  category: clinicalTemplateCategorySchema,
  title: z
    .string()
    .trim()
    .min(1, "Informe o título do modelo.")
    .max(160, "O título do modelo deve ter no máximo 160 caracteres."),
  content: z
    .record(z.string(), z.unknown())
    .refine((value) => Object.keys(value).length > 0, {
      message: "O conteúdo do modelo é obrigatório.",
    }),
});

export type CreateClinicalTemplateInput = z.input<typeof createClinicalTemplateSchema>;

export const templateIdParamSchema = z.string().uuid("ID de modelo inválido.");

export class ClinicalTemplateNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "CLINICAL_TEMPLATE_NOT_FOUND" as const;
  public readonly templateId: string;
  public readonly userMessagePtBr = "Modelo clínico não encontrado.";

  constructor(templateId: string) {
    super(`Clinical template ${templateId} not found`);
    this.name = "ClinicalTemplateNotFoundError";
    this.templateId = templateId;
  }
}

export interface DeletedClinicalTemplateResult {
  readonly id: string;
  readonly deleted: true;
}

function resolveActorRole(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

function resolveAuthorizedProfessionalId(actor: AuthActor): string | null {
  if (actor.isActive === false) {
    return null;
  }

  const isDoctor = hasRole(actor, "DOCTOR") && hasActiveCouncil(actor, "CRM");
  const isPsychologist = hasRole(actor, "PSYCHOLOGIST") && hasActiveCouncil(actor, "CRP");

  if (!isDoctor && !isPsychologist) {
    return null;
  }

  if (actor.professionalId === null || actor.professionalId.trim().length === 0) {
    return null;
  }

  return actor.professionalId;
}

function createTemplateAuthError(
  actor: AuthActor,
  action: "read" | "create" | "delete",
  userMessagePtBr = "Acesso negado: apenas médicos ou psicólogos com registro ativo podem gerenciar modelos clínicos.",
): AuthorizationError {
  return new AuthorizationError({
    actorId: actor.userId,
    resource: "clinical_records",
    action,
    userMessagePtBr,
  });
}

/** Commits the ACCESS_DENIED audit in its own transaction, so it survives the error that follows. */
async function recordTemplateAccessDenied(
  scope: TenantScope,
  actor: AuthActor,
  resourceId: string | null,
  clientMeta: RequestClientMetadata,
  reason: string,
): Promise<void> {
  await scope.run((tx) =>
    recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "ACCESS_DENIED",
      resourceType: "clinical_templates",
      resourceId,
      patientId: null,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: { reason },
    }),
  );
}

/**
 * Lists clinical templates strictly owned by the authenticated clinical professional
 * (`DOCTOR` with active CRM or `PSYCHOLOGIST` with active CRP), ordered by `title`.
 */
export async function listTemplates(
  scope: TenantScope,
  actor: AuthActor,
  filters: ListTemplatesFilter = {},
): Promise<readonly ClinicalTemplate[]> {
  const parsedFilters = listTemplatesFilterSchema.parse(filters);
  const professionalId = resolveAuthorizedProfessionalId(actor);

  if (professionalId === null) {
    throw createTemplateAuthError(actor, "read");
  }

  const conditions: SQL[] = [eq(clinicalTemplates.professionalId, professionalId)];
  if (parsedFilters.category !== undefined) {
    conditions.push(eq(clinicalTemplates.category, parsedFilters.category));
  }

  return scope.run((tx) =>
    tx.select().from(clinicalTemplates).where(and(...conditions)).orderBy(asc(clinicalTemplates.title)),
  );
}

/**
 * Creates a clinical template scoped to `actor.professionalId` with a UUIDv7 identifier
 * and a fail-closed `CLINICAL_TEMPLATE_CREATED` audit event.
 */
export async function createTemplate(
  scope: TenantScope,
  actor: AuthActor,
  input: CreateClinicalTemplateInput,
  clientMeta: RequestClientMetadata,
): Promise<ClinicalTemplate> {
  const parsed = createClinicalTemplateSchema.parse(input);
  const professionalId = resolveAuthorizedProfessionalId(actor);

  if (professionalId === null) {
    await recordTemplateAccessDenied(
      scope,
      actor,
      null,
      clientMeta,
      "Only active clinical professionals (DOCTOR/PSYCHOLOGIST) may create clinical templates",
    );
    throw createTemplateAuthError(actor, "create");
  }

  return scope.run(async (tx) => {
    const id = generateUuidV7();
    const [created] = await tx
      .insert(clinicalTemplates)
      .values({
        id,
        professionalId,
        category: parsed.category,
        title: parsed.title,
        content: parsed.content,
      })
      .returning();

    if (created === undefined) {
      throw new Error("Clinical template insert returned no row");
    }

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "CLINICAL_TEMPLATE_CREATED",
      resourceType: "clinical_templates",
      resourceId: created.id,
      patientId: null,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: {
        category: created.category,
        professionalId,
      },
    });

    return created;
  });
}

/**
 * Deletes a clinical template owned by `actor.professionalId` and records a fail-closed
 * `CLINICAL_TEMPLATE_DELETED` audit event.
 */
export async function deleteTemplate(
  scope: TenantScope,
  actor: AuthActor,
  templateId: string,
  clientMeta: RequestClientMetadata,
): Promise<DeletedClinicalTemplateResult> {
  const validTemplateId = templateIdParamSchema.parse(templateId);
  const professionalId = resolveAuthorizedProfessionalId(actor);

  if (professionalId === null) {
    await recordTemplateAccessDenied(
      scope,
      actor,
      validTemplateId,
      clientMeta,
      "Only active clinical professionals (DOCTOR/PSYCHOLOGIST) may delete clinical templates",
    );
    throw createTemplateAuthError(actor, "delete");
  }

  const [existing] = await scope.run((tx) =>
    tx
      .select({
        id: clinicalTemplates.id,
        professionalId: clinicalTemplates.professionalId,
        category: clinicalTemplates.category,
      })
      .from(clinicalTemplates)
      .where(eq(clinicalTemplates.id, validTemplateId))
      .limit(1),
  );


  if (existing === undefined) {
    throw new ClinicalTemplateNotFoundError(validTemplateId);
  }

  if (existing.professionalId !== professionalId) {
    await recordTemplateAccessDenied(
      scope,
      actor,
      validTemplateId,
      clientMeta,
      "Attempted to delete clinical template owned by another professional",
    );
    throw createTemplateAuthError(
      actor,
      "delete",
      "Acesso negado: você só pode excluir seus próprios modelos clínicos.",
    );
  }

  return scope.run(async (tx) => {
    const [deleted] = await tx
      .delete(clinicalTemplates)
      .where(
        and(
          eq(clinicalTemplates.id, validTemplateId),
          eq(clinicalTemplates.professionalId, professionalId),
        ),
      )
      .returning({ id: clinicalTemplates.id, category: clinicalTemplates.category });

    if (deleted === undefined) {
      throw new ClinicalTemplateNotFoundError(validTemplateId);
    }

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "CLINICAL_TEMPLATE_DELETED",
      resourceType: "clinical_templates",
      resourceId: deleted.id,
      patientId: null,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: {
        category: deleted.category,
        professionalId,
      },
    });

    return {
      id: deleted.id,
      deleted: true as const,
    };
  });
}
