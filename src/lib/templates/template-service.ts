import { and, asc, eq, inArray, or } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { z } from "zod";
import { clinicalTemplates } from "@/db/schema";
import type { ClinicalTemplate } from "@/db/schema";
import { CLINICAL_TEMPLATE_CATEGORIES } from "@/db/schema/enums";
import type { ClinicalTemplateCategory, ClinicalTemplateScope } from "@/db/schema/enums";
import { generateUuidV7 } from "@/db/uuid";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { isPgUniqueViolation } from "@/lib/admin/clinic-catalog-errors";
import type { AuditAction } from "@/lib/audit/audit-actions";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { Action } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import {
  canAuthor,
  canEdit,
  canRead,
  isAuthor,
  listableCategories,
  resolveTemplateAccess,
} from "./template-access";
import type { TemplateAccess } from "./template-access";
import {
  TEMPLATE_CATEGORY_DOMAIN,
  parseSnippetTrigger,
  parseTemplateContent,
} from "./template-content";
import type { TemplateContent } from "./template-content";

export const clinicalTemplateCategorySchema = z.enum(CLINICAL_TEMPLATE_CATEGORIES);

export const listTemplatesFilterSchema = z.object({
  category: clinicalTemplateCategorySchema.optional(),
});

export type ListTemplatesFilter = z.input<typeof listTemplatesFilterSchema>;

const templateTitleSchema = z
  .string()
  .trim()
  .min(1, "Informe o título do modelo.")
  .max(160, "O título do modelo deve ter no máximo 160 caracteres.");

const triggerInputSchema = z
  .string()
  .max(40, "O atalho deve ter no máximo 24 caracteres.")
  .nullable()
  .optional();

/** `content` is checked against its category's shape by the service (`templateContentSchema`). */
export const createClinicalTemplateSchema = z.object({
  category: clinicalTemplateCategorySchema,
  title: templateTitleSchema,
  content: z.unknown(),
  trigger: triggerInputSchema,
});

export type CreateClinicalTemplateInput = z.input<typeof createClinicalTemplateSchema>;

export const updateClinicalTemplateSchema = z
  .object({
    title: templateTitleSchema.optional(),
    content: z.unknown().optional(),
    trigger: triggerInputSchema,
  })
  .refine(
    (value) =>
      value.title !== undefined || value.content !== undefined || value.trigger !== undefined,
    {
      message: "Nada a alterar no modelo.",
    },
  );

export type UpdateClinicalTemplateInput = z.input<typeof updateClinicalTemplateSchema>;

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

/** Content, shortcut or state that the template's rules refuse (422, message in pt-BR). */
export class ClinicalTemplateValidationError extends Error {
  public readonly statusCode = 422 as const;
  public readonly code = "CLINICAL_TEMPLATE_INVALID" as const;
  public readonly userMessagePtBr: string;

  constructor(userMessagePtBr: string) {
    super("Clinical template refused by validation");
    this.name = "ClinicalTemplateValidationError";
    this.userMessagePtBr = userMessagePtBr;
  }
}

const DUPLICATE_TRIGGER_MESSAGE = "Já existe um atalho com esse nome.";

/** Review N13: sharing copies the shortcut, so a clash is with another clinic template, not the actor's. */
function clinicTriggerTakenMessage(trigger: string | null): string {
  return trigger === null
    ? DUPLICATE_TRIGGER_MESSAGE
    : `Outro modelo da clínica já usa o atalho .${trigger}. Altere o atalho deste modelo antes de compartilhá-lo.`;
}

/** A template as the actor sees it: content validated on read, or `null` when it no longer fits. */
export interface ClinicalTemplateView {
  readonly id: string;
  readonly professionalId: string;
  readonly category: ClinicalTemplateCategory;
  readonly scope: ClinicalTemplateScope;
  readonly title: string;
  readonly trigger: string | null;
  readonly compatible: boolean;
  readonly content: TemplateContent | null;
  readonly isOwn: boolean;
  readonly canEdit: boolean;
  readonly updatedByUserId: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface DeletedClinicalTemplateResult {
  readonly id: string;
  readonly deleted: true;
}

function toView(access: TemplateAccess, row: ClinicalTemplate): ClinicalTemplateView {
  const parsed = parseTemplateContent(row.category, row.content);
  return {
    id: row.id,
    professionalId: row.professionalId,
    category: row.category,
    scope: row.scope,
    title: row.title,
    trigger: row.trigger,
    compatible: parsed.ok,
    content: parsed.ok ? parsed.content : null,
    isOwn: isAuthor(access, row),
    canEdit: canEdit(access, row),
    updatedByUserId: row.updatedByUserId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function resolveActorRole(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

function denied(actor: AuthActor, action: Action, userMessagePtBr: string): AuthorizationError {
  return new AuthorizationError({
    actorId: actor.userId,
    resource: "clinical_records",
    action,
    userMessagePtBr,
  });
}

const NO_ACCESS_MESSAGE =
  "Acesso negado: apenas médicos ou psicólogos com registro ativo podem gerenciar modelos clínicos.";
const NOT_EDITABLE_MESSAGE =
  "Acesso negado: um modelo pessoal só pode ser alterado pelo autor; um modelo da clínica, pelo autor ou por um administrador.";
const CATEGORY_DENIED_MESSAGE =
  "Acesso negado: esta categoria de modelo não pertence ao seu conselho profissional.";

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

async function recordTemplateEvent(
  tx: TenantTx,
  actor: AuthActor,
  action: AuditAction,
  template: ClinicalTemplate,
  clientMeta: RequestClientMetadata,
  extra: Readonly<Record<string, string>> = {},
): Promise<void> {
  await recordAuditEvent(tx, {
    actorId: actor.userId,
    actorRole: resolveActorRole(actor),
    action,
    resourceType: "clinical_templates",
    resourceId: template.id,
    patientId: null,
    ipAddress: clientMeta.ipAddress,
    userAgent: clientMeta.userAgent,
    metadata: {
      category: template.category,
      scope: template.scope,
      professionalId: template.professionalId,
      ...extra,
    },
  });
}

async function requireAccess(
  scope: TenantScope,
  actor: AuthActor,
  action: Action,
  resourceId: string | null,
  clientMeta: RequestClientMetadata | null,
): Promise<TemplateAccess> {
  const access = resolveTemplateAccess(actor);
  if (access === null) {
    if (clientMeta !== null) {
      await recordTemplateAccessDenied(
        scope,
        actor,
        resourceId,
        clientMeta,
        "Actor holds no clinical council nor ADMIN",
      );
    }
    throw denied(actor, action, NO_ACCESS_MESSAGE);
  }
  return access;
}

function validContent(category: ClinicalTemplateCategory, content: unknown): TemplateContent {
  const parsed = parseTemplateContent(category, content);
  if (!parsed.ok) {
    throw new ClinicalTemplateValidationError(parsed.message);
  }
  return parsed.content;
}

/** `undefined` keeps the current shortcut; `null` or blank clears it. */
function resolveTrigger(
  category: ClinicalTemplateCategory,
  raw: string | null | undefined,
): string | null | undefined {
  if (raw === undefined) {
    return undefined;
  }
  if (raw === null || raw.trim().length === 0) {
    return null;
  }
  if (category !== "SOAP_SNIPPET") {
    throw new ClinicalTemplateValidationError("Apenas trechos SOAP podem ter atalho.");
  }
  const parsed = parseSnippetTrigger(raw);
  if (!parsed.ok) {
    throw new ClinicalTemplateValidationError(parsed.message);
  }
  return parsed.trigger;
}

/** Runs a write whose only unique constraints are the shortcut ones, mapping a clash to 422. */
async function writeWithTrigger<T>(
  scope: TenantScope,
  write: (tx: TenantTx) => Promise<T>,
  duplicateMessage: string = DUPLICATE_TRIGGER_MESSAGE,
): Promise<T> {
  try {
    return await scope.run(write);
  } catch (error: unknown) {
    if (isPgUniqueViolation(error)) {
      throw new ClinicalTemplateValidationError(duplicateMessage);
    }
    throw error;
  }
}

async function loadTemplate(scope: TenantScope, templateId: string): Promise<ClinicalTemplate> {
  const [row] = await scope.run((tx) =>
    tx.select().from(clinicalTemplates).where(eq(clinicalTemplates.id, templateId)).limit(1),
  );
  if (row === undefined) {
    throw new ClinicalTemplateNotFoundError(templateId);
  }
  return row;
}

/** Loads a template the actor may see; a hidden one is refused (403) and audited. */
async function loadReadable(
  scope: TenantScope,
  actor: AuthActor,
  access: TemplateAccess,
  templateId: string,
  action: Action,
  clientMeta: RequestClientMetadata,
): Promise<ClinicalTemplate> {
  const row = await loadTemplate(scope, templateId);
  if (!canRead(access, row)) {
    await recordTemplateAccessDenied(
      scope,
      actor,
      templateId,
      clientMeta,
      `Template not visible to actor (${action})`,
    );
    throw denied(actor, action, NOT_EDITABLE_MESSAGE);
  }
  return row;
}

async function loadEditable(
  scope: TenantScope,
  actor: AuthActor,
  access: TemplateAccess,
  templateId: string,
  action: Action,
  clientMeta: RequestClientMetadata,
): Promise<ClinicalTemplate> {
  const row = await loadReadable(scope, actor, access, templateId, action, clientMeta);
  if (!canEdit(access, row)) {
    await recordTemplateAccessDenied(
      scope,
      actor,
      templateId,
      clientMeta,
      `Template not editable by actor (${action})`,
    );
    throw denied(actor, action, NOT_EDITABLE_MESSAGE);
  }
  return row;
}

async function insertTemplate(
  scope: TenantScope,
  actor: AuthActor,
  access: TemplateAccess,
  values: {
    readonly professionalId: string;
    readonly category: ClinicalTemplateCategory;
    readonly scope: ClinicalTemplateScope;
    readonly title: string;
    readonly trigger: string | null;
    readonly content: TemplateContent;
  },
  audit: { readonly action: AuditAction; readonly extra?: Readonly<Record<string, string>> },
  clientMeta: RequestClientMetadata,
): Promise<ClinicalTemplateView> {
  return writeWithTrigger(scope, async (tx) => {
    const [created] = await tx
      .insert(clinicalTemplates)
      .values({ id: generateUuidV7(), ...values, updatedByUserId: actor.userId })
      .returning();
    if (created === undefined) {
      throw new Error("Clinical template insert returned no row");
    }
    await recordTemplateEvent(tx, actor, audit.action, created, clientMeta, audit.extra);
    return toView(access, created);
  });
}

/**
 * Lists the templates the actor may use, ordered by `title`: a doctor's own and the clinic's
 * medical templates, a psychologist's own session templates, or an ADMIN's clinic templates.
 * Asking for a category outside the actor's council is refused (403); with `clientMeta` (a
 * request), the refusal is audited as `ACCESS_DENIED`.
 */
export async function listTemplates(
  scope: TenantScope,
  actor: AuthActor,
  filters: ListTemplatesFilter = {},
  clientMeta: RequestClientMetadata | null = null,
): Promise<readonly ClinicalTemplateView[]> {
  const parsedFilters = listTemplatesFilterSchema.parse(filters);
  const access = await requireAccess(scope, actor, "read", null, clientMeta);
  const categories = listableCategories(access);

  if (parsedFilters.category !== undefined && !categories.includes(parsedFilters.category)) {
    if (clientMeta !== null) {
      const reason = `Category ${parsedFilters.category} outside the actor's council`;
      await recordTemplateAccessDenied(scope, actor, null, clientMeta, reason);
    }
    throw denied(actor, "read", CATEGORY_DENIED_MESSAGE);
  }

  const visibility: SQL[] = [eq(clinicalTemplates.scope, "CLINIC")];
  if (access.professionalId !== null) {
    visibility.push(eq(clinicalTemplates.professionalId, access.professionalId));
  }
  const conditions: SQL[] = [
    inArray(
      clinicalTemplates.category,
      parsedFilters.category === undefined ? [...categories] : [parsedFilters.category],
    ),
  ];
  const visible = or(...visibility);
  if (visible !== undefined) {
    conditions.push(visible);
  }

  const rows = await scope.run((tx) =>
    tx
      .select()
      .from(clinicalTemplates)
      .where(and(...conditions))
      .orderBy(asc(clinicalTemplates.title)),
  );
  return rows.filter((row) => canRead(access, row)).map((row) => toView(access, row));
}

/** Creates a personal template of the actor, validated against its category's shape. */
export async function createTemplate(
  scope: TenantScope,
  actor: AuthActor,
  input: CreateClinicalTemplateInput,
  clientMeta: RequestClientMetadata,
): Promise<ClinicalTemplateView> {
  const parsed = createClinicalTemplateSchema.parse(input);
  const access = await requireAccess(scope, actor, "create", null, clientMeta);
  if (access.professionalId === null || !canAuthor(access, parsed.category)) {
    await recordTemplateAccessDenied(
      scope,
      actor,
      null,
      clientMeta,
      "Category outside the actor's council domain",
    );
    throw denied(
      actor,
      "create",
      access.professionalId === null ? NO_ACCESS_MESSAGE : CATEGORY_DENIED_MESSAGE,
    );
  }
  const content = validContent(parsed.category, parsed.content);
  const trigger = resolveTrigger(parsed.category, parsed.trigger) ?? null;

  return insertTemplate(
    scope,
    actor,
    access,
    {
      professionalId: access.professionalId,
      category: parsed.category,
      scope: "PERSONAL",
      title: parsed.title,
      trigger,
      content,
    },
    { action: "CLINICAL_TEMPLATE_CREATED" },
    clientMeta,
  );
}

/** Edits title, content or shortcut: the author, or an ADMIN for a clinic template. */
export async function updateTemplate(
  scope: TenantScope,
  actor: AuthActor,
  templateId: string,
  input: UpdateClinicalTemplateInput,
  clientMeta: RequestClientMetadata,
): Promise<ClinicalTemplateView> {
  const validTemplateId = templateIdParamSchema.parse(templateId);
  const parsed = updateClinicalTemplateSchema.parse(input);
  const access = await requireAccess(scope, actor, "update", validTemplateId, clientMeta);
  const existing = await loadEditable(scope, actor, access, validTemplateId, "update", clientMeta);

  const content =
    parsed.content === undefined ? undefined : validContent(existing.category, parsed.content);
  const trigger = resolveTrigger(existing.category, parsed.trigger);

  return writeWithTrigger(scope, async (tx) => {
    const [updated] = await tx
      .update(clinicalTemplates)
      .set({
        ...(parsed.title === undefined ? {} : { title: parsed.title }),
        ...(content === undefined ? {} : { content }),
        ...(trigger === undefined ? {} : { trigger }),
        updatedByUserId: actor.userId,
        updatedAt: new Date(),
      })
      .where(eq(clinicalTemplates.id, validTemplateId))
      .returning();
    if (updated === undefined) {
      throw new ClinicalTemplateNotFoundError(validTemplateId);
    }
    await recordTemplateEvent(tx, actor, "CLINICAL_TEMPLATE_UPDATED", updated, clientMeta, {
      changed: [
        parsed.title === undefined ? null : "title",
        content === undefined ? null : "content",
        trigger === undefined ? null : "trigger",
      ]
        .filter((field) => field !== null)
        .join(","),
    });
    return toView(access, updated);
  });
}

/** Copies a template the actor sees into a new personal template of theirs, without shortcut. */
export async function duplicateTemplate(
  scope: TenantScope,
  actor: AuthActor,
  templateId: string,
  clientMeta: RequestClientMetadata,
): Promise<ClinicalTemplateView> {
  const validTemplateId = templateIdParamSchema.parse(templateId);
  const access = await requireAccess(scope, actor, "create", validTemplateId, clientMeta);
  const source = await loadReadable(scope, actor, access, validTemplateId, "create", clientMeta);
  if (access.professionalId === null || !canAuthor(access, source.category)) {
    await recordTemplateAccessDenied(
      scope,
      actor,
      validTemplateId,
      clientMeta,
      "Duplicate without authoring rights",
    );
    throw denied(actor, "create", NO_ACCESS_MESSAGE);
  }
  const content = validContent(source.category, source.content);

  return insertTemplate(
    scope,
    actor,
    access,
    {
      professionalId: access.professionalId,
      category: source.category,
      scope: "PERSONAL",
      title: `${source.title.slice(0, 152)} (cópia)`,
      trigger: null,
      content,
    },
    { action: "CLINICAL_TEMPLATE_CREATED", extra: { duplicatedFromTemplateId: source.id } },
    clientMeta,
  );
}

/**
 * Shares one of the author's personal medical templates with the clinic: a `CLINIC` copy, audited
 * as `CLINICAL_TEMPLATE_SHARED`. Psychology templates are never shared (Res. CFP 001/2009).
 */
export async function shareTemplate(
  scope: TenantScope,
  actor: AuthActor,
  templateId: string,
  clientMeta: RequestClientMetadata,
): Promise<ClinicalTemplateView> {
  const validTemplateId = templateIdParamSchema.parse(templateId);
  const access = await requireAccess(scope, actor, "create", validTemplateId, clientMeta);
  const source = await loadReadable(scope, actor, access, validTemplateId, "create", clientMeta);

  if (TEMPLATE_CATEGORY_DOMAIN[source.category] === "PSYCHOLOGY") {
    await recordTemplateAccessDenied(
      scope,
      actor,
      validTemplateId,
      clientMeta,
      "Psychology templates are never shared",
    );
    throw denied(actor, "create", "Modelos de psicologia não podem ser compartilhados.");
  }
  if (!isAuthor(access, source)) {
    await recordTemplateAccessDenied(
      scope,
      actor,
      validTemplateId,
      clientMeta,
      "Only the author shares a template",
    );
    throw denied(actor, "create", "Acesso negado: apenas o autor pode compartilhar este modelo.");
  }
  if (source.scope === "CLINIC") {
    throw new ClinicalTemplateValidationError("Este modelo já é compartilhado com a clínica.");
  }

  return writeWithTrigger(
    scope,
    async (tx) => {
      // Review I6: one clinic copy per personal template. Locking the source serializes concurrent
      // shares, and the copy is made from the source as read under that lock; the unique index on
      // `shared_from_template_id` is the database's backstop.
      const [locked] = await tx
        .select()
        .from(clinicalTemplates)
        .where(eq(clinicalTemplates.id, source.id))
        .for("no key update")
        .limit(1);
      if (locked === undefined) {
        throw new ClinicalTemplateNotFoundError(source.id);
      }
      const [alreadyShared] = await tx
        .select()
        .from(clinicalTemplates)
        .where(eq(clinicalTemplates.sharedFromTemplateId, locked.id))
        .limit(1);
      if (alreadyShared !== undefined) {
        return toView(access, alreadyShared);
      }
      const content = parseTemplateContent(locked.category, locked.content);
      if (!content.ok) {
        throw new ClinicalTemplateValidationError("Corrija o modelo antes de compartilhá-lo.");
      }
      if (locked.trigger !== null) {
        const [clash] = await tx
          .select({ id: clinicalTemplates.id })
          .from(clinicalTemplates)
          .where(
            and(
              eq(clinicalTemplates.scope, "CLINIC"),
              eq(clinicalTemplates.trigger, locked.trigger),
            ),
          )
          .limit(1);
        if (clash !== undefined) {
          throw new ClinicalTemplateValidationError(clinicTriggerTakenMessage(locked.trigger));
        }
      }
      const [created] = await tx
        .insert(clinicalTemplates)
        .values({
          id: generateUuidV7(),
          professionalId: locked.professionalId,
          category: locked.category,
          scope: "CLINIC",
          title: locked.title,
          trigger: locked.trigger,
          content: content.content,
          sharedFromTemplateId: locked.id,
          updatedByUserId: actor.userId,
        })
        .returning();
      if (created === undefined) {
        throw new Error("Clinical template insert returned no row");
      }
      await recordTemplateEvent(tx, actor, "CLINICAL_TEMPLATE_SHARED", created, clientMeta, {
        sourceTemplateId: locked.id,
      });
      return toView(access, created);
      // A share racing another one that takes the same shortcut meets the unique index instead.
    },
    clinicTriggerTakenMessage(source.trigger),
  );
}

/** Deletes a template: the author, or an ADMIN for a clinic template. */
export async function deleteTemplate(
  scope: TenantScope,
  actor: AuthActor,
  templateId: string,
  clientMeta: RequestClientMetadata,
): Promise<DeletedClinicalTemplateResult> {
  const validTemplateId = templateIdParamSchema.parse(templateId);
  const access = await requireAccess(scope, actor, "delete", validTemplateId, clientMeta);
  await loadEditable(scope, actor, access, validTemplateId, "delete", clientMeta);

  return scope.run(async (tx) => {
    const [deleted] = await tx
      .delete(clinicalTemplates)
      .where(eq(clinicalTemplates.id, validTemplateId))
      .returning();
    if (deleted === undefined) {
      throw new ClinicalTemplateNotFoundError(validTemplateId);
    }
    await recordTemplateEvent(tx, actor, "CLINICAL_TEMPLATE_DELETED", deleted, clientMeta);
    return { id: deleted.id, deleted: true as const };
  });
}
