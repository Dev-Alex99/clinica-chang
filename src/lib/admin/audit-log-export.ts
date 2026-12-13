import { count, eq } from "drizzle-orm";
import { auditLogs, users } from "@/db/schema";
import type { TenantScope } from "@/db/tenant-scope";
import {
  auditActionCategory,
  getAuditActionCategoryLabel,
} from "@/lib/audit/audit-action-categories";
import { getAuditActionLabel } from "@/lib/audit/audit-actions";
import { getAuditResourceTypeLabel } from "@/lib/audit/audit-resource-types";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { getAuditActorRoleLabel } from "@/lib/audit/audit-actor-roles";
import { assertAuthorized } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import {
  AUDIT_LOG_COLUMNS,
  AUDIT_LOG_ORDER,
  auditLogFiltersSchema,
  auditLogWhereClause,
  type AuditLogFilters,
} from "./audit-console-service";
import { resolveActorRole } from "./clinic-catalog-errors";
import { escapeCsvCell } from "./reports-service";

/** Above this many events the export asks for a narrower period instead of cutting the file. */
export const AUDIT_EXPORT_MAX_ROWS = 50_000;

export class AuditExportTooLargeError extends Error {
  public readonly statusCode = 422 as const;
  public readonly code = "AUDIT_EXPORT_TOO_LARGE" as const;
  public readonly userMessagePtBr: string;

  constructor(eventCount: number, maxRows: number) {
    super(`Audit export of ${String(eventCount)} events exceeds ${String(maxRows)}`);
    this.name = "AuditExportTooLargeError";
    this.userMessagePtBr = `O filtro reúne ${eventCount.toLocaleString("pt-BR")} eventos, acima do limite de ${maxRows.toLocaleString("pt-BR")} por arquivo. Escolha um período menor.`;
  }
}

export interface ExportedAuditLogCsv {
  readonly csv: string;
  readonly filename: string;
  readonly eventCount: number;
}

const CSV_HEADERS = [
  "Data e hora",
  "Usuário",
  "E-mail",
  "Perfil",
  "Tipo",
  "Atividade",
  "Código da atividade",
  "Área",
  "ID do recurso",
  "ID do paciente",
  "Origem",
  "Navegador",
  "ID do evento",
] as const;

const BAHIA_DATE_TIME = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Bahia",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});

function formatBahiaDateTime(date: Date): string {
  return BAHIA_DATE_TIME.format(date).replace(",", "");
}

function filenameFor(filters: AuditLogFilters, now: Date): string {
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bahia" }).format(now);
  const from = filters.fromDate ?? "inicio";
  const to = filters.toDate ?? today;
  return `registro-de-atividades-${from}-a-${to}.csv`;
}

/**
 * The audit trail that matches the console's filters as a Brazilian Excel CSV (09/04): one line
 * per event, never grouped, with the pt-BR label next to the stored code. Metadata stays out of
 * the file (ADMIN sees who did what, never clinical content). The read and the `REPORT_EXPORTED`
 * event share one transaction, so a file is never handed out unaudited.
 */
export async function exportAuditLogsCsv(
  scope: TenantScope,
  actor: AuthActor,
  filters: Partial<AuditLogFilters>,
  clientMeta: RequestClientMetadata,
  options: { readonly maxRows?: number; readonly now?: Date } = {},
): Promise<ExportedAuditLogCsv> {
  assertAuthorized(actor, "audit_logs", "export");
  const parsed = auditLogFiltersSchema.parse(filters);
  const maxRows = options.maxRows ?? AUDIT_EXPORT_MAX_ROWS;
  const whereClause = auditLogWhereClause(parsed);

  const rows = await scope.run(async (tx) => {
    const [totalRow] = await tx.select({ total: count() }).from(auditLogs).where(whereClause);
    const total = totalRow?.total ?? 0;
    if (total > maxRows) {
      throw new AuditExportTooLargeError(total, maxRows);
    }
    const events = await tx
      .select(AUDIT_LOG_COLUMNS)
      .from(auditLogs)
      .leftJoin(users, eq(auditLogs.actorId, users.id))
      .where(whereClause)
      .orderBy(...AUDIT_LOG_ORDER);
    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "REPORT_EXPORTED",
      resourceType: "audit_logs",
      resourceId: null,
      patientId: null,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: {
        reportType: "AUDIT_LOG",
        format: "csv",
        eventCount: events.length,
        // The names of the filters used, never their values (a patient id stays out of metadata).
        filters: Object.entries(filters).flatMap(([key, value]) =>
          value === undefined ? [] : [key],
        ),
      },
    });
    return events;
  });

  const lines = rows.map((row) =>
    [
      formatBahiaDateTime(row.createdAt),
      row.actorName ?? (row.actorId === null ? "Sistema" : null),
      row.actorEmail,
      row.actorRole === null ? null : getAuditActorRoleLabel(row.actorRole),
      getAuditActionCategoryLabel(auditActionCategory(row.action)),
      getAuditActionLabel(row.action),
      row.action,
      getAuditResourceTypeLabel(row.resourceType),
      row.resourceId,
      row.patientId,
      row.ipAddress,
      row.userAgent,
      row.id,
    ]
      .map(escapeCsvCell)
      .join(";"),
  );

  return {
    csv: `﻿${[CSV_HEADERS.join(";"), ...lines].join("\r\n")}\r\n`,
    filename: filenameFor(parsed, options.now ?? new Date()),
    eventCount: rows.length,
  };
}
