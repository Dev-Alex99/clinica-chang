import { and, count, desc, eq, gte, inArray, lte } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { z } from "zod";
import { auditLogs, users } from "@/db/schema";
import type { TenantScope } from "@/db/tenant-scope";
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

export const listAuditLogsFilterSchema = z.object({
  action: auditActionSchema.optional(),
  resourceType: auditResourceTypeSchema.optional(),
  actorId: z.string().uuid("ID do ator inválido.").optional(),
  patientId: z.string().uuid("ID do paciente inválido.").optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().min(0).default(0),
});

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

  const conditions: SQL[] = [];
  if (parsed.action !== undefined) {
    // A legacy action code (`VITAL_SIGNS_VIEWED`) is matched by the action that replaced it.
    conditions.push(inArray(auditLogs.action, storedAuditActionCodes(parsed.action)));
  }
  if (parsed.resourceType !== undefined) {
    // `audit_logs` is append-only: legacy spellings are matched, never rewritten.
    conditions.push(
      inArray(auditLogs.resourceType, getStoredAuditResourceTypeVariants(parsed.resourceType)),
    );
  }
  if (parsed.actorId !== undefined) {
    conditions.push(eq(auditLogs.actorId, parsed.actorId));
  }
  if (parsed.patientId !== undefined) {
    conditions.push(eq(auditLogs.patientId, parsed.patientId));
  }
  if (parsed.from !== undefined) {
    conditions.push(gte(auditLogs.createdAt, parsed.from));
  }
  if (parsed.to !== undefined) {
    conditions.push(lte(auditLogs.createdAt, parsed.to));
  }

  const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

  const { rows, total } = await scope.run(async (tx) => {
    const pageRows = await tx
      .select({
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
      })
      .from(auditLogs)
      .leftJoin(users, eq(auditLogs.actorId, users.id))
      .where(whereClause)
      .orderBy(desc(auditLogs.createdAt))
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
