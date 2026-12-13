import { and, count, desc, eq, gte, inArray, lte } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { z } from "zod";
import { auditLogs, users } from "@/db/schema";
import type { TenantScope } from "@/db/tenant-scope";
import {
  auditActionCategorySchema,
  storedAuditActionCodesOfCategory,
} from "@/lib/audit/audit-action-categories";
import { auditActionSchema, storedAuditActionCodes } from "@/lib/audit/audit-actions";
import {
  auditResourceTypeSchema,
  getStoredAuditResourceTypeVariants,
} from "@/lib/audit/audit-resource-types";
import { assertAuthorized } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";

const FORBIDDEN_METADATA_KEYS = new Set([
  "subjective",
  "objective",
  "assessment",
  "plan",
  "clinicalNotes",
  "psychologyNotes",
  "sessionNotes",
  "diagnosis",
  "body",
  "cpf",
  "cns",
]);

const bahiaDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Data inválida.")
  .refine((value) => !Number.isNaN(Date.parse(`${value}T00:00:00.000-03:00`)), "Data inválida.");

/** The filters shared by the console and its CSV export (09/04). */
export const auditLogFilterFieldsSchema = z.object({
  action: auditActionSchema.optional(),
  /** Leitura, escrita, acesso or administração. */
  category: auditActionCategorySchema.optional(),
  resourceType: auditResourceTypeSchema.optional(),
  actorId: z.string().uuid("ID do ator inválido.").optional(),
  patientId: z.string().uuid("ID do paciente inválido.").optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  /** First and last clinic day (`YYYY-MM-DD`, America/Bahia), both included. */
  fromDate: bahiaDateSchema.optional(),
  toDate: bahiaDateSchema.optional(),
});

function periodInOrder(filters: {
  readonly fromDate?: string | undefined;
  readonly toDate?: string | undefined;
}): boolean {
  return (
    filters.fromDate === undefined ||
    filters.toDate === undefined ||
    filters.fromDate <= filters.toDate
  );
}

const PERIOD_ORDER_ISSUE = {
  message: "A data final deve ser igual ou posterior à data inicial.",
  path: ["toDate"],
};

export const auditLogFiltersSchema = auditLogFilterFieldsSchema.refine(
  periodInOrder,
  PERIOD_ORDER_ISSUE,
);

export type AuditLogFilters = z.output<typeof auditLogFilterFieldsSchema>;

export const listAuditLogsFilterSchema = auditLogFilterFieldsSchema
  .extend({
    limit: z.coerce.number().int().min(1).max(200).default(50),
    offset: z.coerce.number().int().min(0).default(0),
  })
  .refine(periodInOrder, PERIOD_ORDER_ISSUE);

export type ListAuditLogsFilter = z.input<typeof listAuditLogsFilterSchema>;

export interface AuditLogListItem {
  readonly id: string;
  readonly actorId: string | null;
  readonly actorRole: string | null;
  readonly actorName: string | null;
  readonly actorEmail: string | null;
  readonly action: string;
  readonly resourceType: string;
  readonly resourceId: string | null;
  readonly patientId: string | null;
  readonly ipAddress: string | null;
  readonly userAgent: string | null;
  readonly metadata: Record<string, unknown>;
  readonly createdAt: Date;
}

export interface ListAuditLogsResult {
  readonly items: readonly AuditLogListItem[];
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
}

function sanitizeAuditMetadata(raw: Record<string, unknown>): Record<string, unknown> {
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (!FORBIDDEN_METADATA_KEYS.has(key)) {
      sanitized[key] = value;
    }
  }
  return sanitized;
}

/** The columns of a console row: the event and who wrote it (name and e-mail, never content). */
export const AUDIT_LOG_COLUMNS = {
  id: auditLogs.id,
  actorId: auditLogs.actorId,
  actorRole: auditLogs.actorRole,
  actorName: users.fullName,
  actorEmail: users.email,
  action: auditLogs.action,
  resourceType: auditLogs.resourceType,
  resourceId: auditLogs.resourceId,
  patientId: auditLogs.patientId,
  ipAddress: auditLogs.ipAddress,
  userAgent: auditLogs.userAgent,
  metadata: auditLogs.metadata,
  createdAt: auditLogs.createdAt,
};

/** Newest first; the UUIDv7 id breaks ties, so pages never skip or repeat an event. */
export const AUDIT_LOG_ORDER = [desc(auditLogs.createdAt), desc(auditLogs.id)];

/** The `WHERE` of the console and its export: every filter given, combined with AND. */
export function auditLogWhereClause(filters: AuditLogFilters): SQL | undefined {
  const conditions: SQL[] = [];
  if (filters.action !== undefined) {
    // A legacy action code (`VITAL_SIGNS_VIEWED`) is matched by the action that replaced it.
    conditions.push(inArray(auditLogs.action, storedAuditActionCodes(filters.action)));
  }
  if (filters.category !== undefined) {
    conditions.push(inArray(auditLogs.action, storedAuditActionCodesOfCategory(filters.category)));
  }
  if (filters.resourceType !== undefined) {
    // `audit_logs` is append-only: legacy spellings are matched, never rewritten.
    conditions.push(
      inArray(auditLogs.resourceType, getStoredAuditResourceTypeVariants(filters.resourceType)),
    );
  }
  if (filters.actorId !== undefined) {
    conditions.push(eq(auditLogs.actorId, filters.actorId));
  }
  if (filters.patientId !== undefined) {
    conditions.push(eq(auditLogs.patientId, filters.patientId));
  }
  if (filters.from !== undefined) {
    conditions.push(gte(auditLogs.createdAt, filters.from));
  }
  if (filters.to !== undefined) {
    conditions.push(lte(auditLogs.createdAt, filters.to));
  }
  // America/Bahia is permanently UTC-03:00 (no DST).
  if (filters.fromDate !== undefined) {
    conditions.push(gte(auditLogs.createdAt, new Date(`${filters.fromDate}T00:00:00.000-03:00`)));
  }
  if (filters.toDate !== undefined) {
    conditions.push(lte(auditLogs.createdAt, new Date(`${filters.toDate}T23:59:59.999-03:00`)));
  }
  return conditions.length > 0 ? and(...conditions) : undefined;
}

/**
 * Lists the active clinic's paginated LGPD audit logs for `ADMIN` users only. Never exposes
 * clinical plaintext. RLS confines the console to the scope's clinic: other clinics' events and
 * platform events (`clinic_id` NULL: login, CLI) never appear, whatever the filters.
 */
export async function listAuditLogs(
  scope: TenantScope,
  actor: AuthActor,
  filters: ListAuditLogsFilter = {},
): Promise<ListAuditLogsResult> {
  // Without `targetUserId`, `assertAuthorized(actor, "audit_logs", "read")` strictly enforces ADMIN
  assertAuthorized(actor, "audit_logs", "read");

  const parsed = listAuditLogsFilterSchema.parse(filters);

  const whereClause = auditLogWhereClause(parsed);

  const { rows, total } = await scope.run(async (tx) => {
    const pageRows = await tx
      .select(AUDIT_LOG_COLUMNS)
      .from(auditLogs)
      .leftJoin(users, eq(auditLogs.actorId, users.id))
      .where(whereClause)
      .orderBy(...AUDIT_LOG_ORDER)
      .limit(parsed.limit)
      .offset(parsed.offset);
    const [totalRow] = await tx.select({ total: count() }).from(auditLogs).where(whereClause);
    return { rows: pageRows, total: totalRow?.total ?? 0 };
  });

  return {
    items: rows.map((row) => ({
      id: row.id,
      actorId: row.actorId,
      actorRole: row.actorRole,
      actorName: row.actorName,
      actorEmail: row.actorEmail,
      action: row.action,
      resourceType: row.resourceType,
      resourceId: row.resourceId,
      patientId: row.patientId,
      ipAddress: row.ipAddress,
      userAgent: row.userAgent,
      metadata: sanitizeAuditMetadata(row.metadata),
      createdAt: row.createdAt,
    })),
    total,
    limit: parsed.limit,
    offset: parsed.offset,
  };
}
