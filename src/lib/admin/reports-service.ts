import { and, eq, gte, inArray, lte } from "drizzle-orm";
import { z } from "zod";
import { appointments, encounters, professionals, users } from "@/db/schema";
import type { TenantScope } from "@/db/tenant-scope";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { assertAuthorized } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

function isValidCalendarDate(value: string): boolean {
  if (!DATE_PATTERN.test(value)) {
    return false;
  }
  const [yearStr, monthStr, dayStr] = value.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);

  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return false;
  }

  const candidate = new Date(Date.UTC(year, month - 1, day));
  return (
    candidate.getUTCFullYear() === year &&
    candidate.getUTCMonth() === month - 1 &&
    candidate.getUTCDate() === day
  );
}

export const dailyReportOptionsSchema = z.object({
  date: z
    .string()
    .trim()
    .refine(isValidCalendarDate, {
      message: "Data inválida. Informe uma data válida no formato AAAA-MM-DD.",
    })
    .optional(),
});

export type DailyReportOptions = z.input<typeof dailyReportOptionsSchema>;

export interface DailyReportMetrics {
  readonly finishedCount: number;
  readonly inProgressCount: number;
  readonly waitingCount: number;
  readonly noShowCount: number;
  readonly cancelledCount: number;
  readonly avgWaitMinutes: number | null;
  readonly avgConsultationMinutes: number | null;
}

export interface ProfessionalDailyOperationalRow extends DailyReportMetrics {
  readonly professionalId: string;
  readonly professionalName: string;
}

export interface DailyOperationalReport {
  readonly dateBahia: string;
  readonly professionals: readonly ProfessionalDailyOperationalRow[];
  readonly totals: DailyReportMetrics;
}

export interface ExportedDailyReportCsv {
  readonly report: DailyOperationalReport;
  readonly csv: string;
  readonly filename: string;
}

const CSV_HEADERS = [
  "Profissional",
  "Finalizados",
  "Em Atendimento",
  "Aguardando",
  "Faltas",
  "Cancelados",
  "Espera Média (min)",
  "Consulta Média (min)",
] as const;

const CSV_FORMULA_PREFIX_REGEX = /^[\t\r\n ]*[=+\-@]/;

function getTodayBahiaDateString(now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bahia",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);

  const year = parts.find((p) => p.type === "year")?.value ?? "2026";
  const month = parts.find((p) => p.type === "month")?.value ?? "01";
  const day = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${year}-${month}-${day}`;
}

function getBahiaDayUtcRange(dateBahia: string): {
  readonly startUtc: Date;
  readonly endUtc: Date;
} {
  // America/Bahia is permanently UTC-03:00 (no DST)
  return {
    startUtc: new Date(`${dateBahia}T00:00:00.000-03:00`),
    endUtc: new Date(`${dateBahia}T23:59:59.999-03:00`),
  };
}

function resolveActorRole(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

interface MutableAccumulator {
  professionalId: string;
  professionalName: string;
  finishedCount: number;
  inProgressCount: number;
  waitingCount: number;
  noShowCount: number;
  cancelledCount: number;
  waitMinutesSum: number;
  waitMinutesSamples: number;
  consultationMinutesSum: number;
  consultationMinutesSamples: number;
}

function createAccumulator(professionalId: string, professionalName: string): MutableAccumulator {
  return {
    professionalId,
    professionalName,
    finishedCount: 0,
    inProgressCount: 0,
    waitingCount: 0,
    noShowCount: 0,
    cancelledCount: 0,
    waitMinutesSum: 0,
    waitMinutesSamples: 0,
    consultationMinutesSum: 0,
    consultationMinutesSamples: 0,
  };
}

function computeRoundedAverage(sum: number, samples: number): number | null {
  if (samples === 0) {
    return null;
  }
  return Math.round(sum / samples);
}

/**
 * Computes the daily operational report per professional plus clinic-wide totals
 * for a given `America/Bahia` calendar date (defaults to today).
 * Strictly `ADMIN`-only. Contains ZERO clinical or psychological data.
 */
export async function getDailyOperationalReport(
  scope: TenantScope,
  actor: AuthActor,
  options: DailyReportOptions = {},
  now: Date = new Date(),
): Promise<DailyOperationalReport> {
  // Strictly ADMIN-only: `audit_logs:read` (without targetUserId) and `clinic_config:read`
  assertAuthorized(actor, "audit_logs", "read");
  assertAuthorized(actor, "clinic_config", "read");

  const parsed = dailyReportOptionsSchema.parse(options);
  const dateBahia = parsed.date ?? getTodayBahiaDateString(now);
  const { startUtc, endUtc } = getBahiaDayUtcRange(dateBahia);

  // RLS confines both queries to the scope's clinic.
  const { encounterRows, unencounteredAppointmentRows } = await scope.run(async (tx) => ({
    encounterRows: await tx
      .select({
        appointmentId: encounters.appointmentId,
        professionalId: encounters.professionalId,
        professionalName: users.fullName,
        status: encounters.status,
        checkedInAt: encounters.checkedInAt,
        calledAt: encounters.calledAt,
        startedAt: encounters.startedAt,
        finishedAt: encounters.finishedAt,
      })
      .from(encounters)
      .innerJoin(professionals, eq(encounters.professionalId, professionals.id))
      .innerJoin(users, eq(professionals.userId, users.id))
      .where(
        and(gte(encounters.checkedInAt, startUtc), lte(encounters.checkedInAt, endUtc)),
      ),
    unencounteredAppointmentRows: await tx
      .select({
        appointmentId: appointments.id,
        professionalId: appointments.professionalId,
        professionalName: users.fullName,
        status: appointments.status,
      })
      .from(appointments)
      .innerJoin(professionals, eq(appointments.professionalId, professionals.id))
      .innerJoin(users, eq(professionals.userId, users.id))
      .where(
        and(
          gte(appointments.scheduledStart, startUtc),
          lte(appointments.scheduledStart, endUtc),
          inArray(appointments.status, ["NO_SHOW", "CANCELLED"]),
        ),
      ),
  }));

  const byProfessional = new Map<string, MutableAccumulator>();
  const encounteredAppointmentIds = new Set<string>();

  let totalFinished = 0;
  let totalInProgress = 0;
  let totalWaiting = 0;
  let totalNoShow = 0;
  let totalCancelled = 0;
  let totalWaitMinutesSum = 0;
  let totalWaitMinutesSamples = 0;
  let totalConsultationMinutesSum = 0;
  let totalConsultationMinutesSamples = 0;

  const getOrCreate = (professionalId: string, professionalName: string): MutableAccumulator => {
    const existing = byProfessional.get(professionalId);
    if (existing !== undefined) {
      return existing;
    }
    const created = createAccumulator(professionalId, professionalName);
    byProfessional.set(professionalId, created);
    return created;
  };

  for (const row of encounterRows) {
    if (row.appointmentId !== null) {
      encounteredAppointmentIds.add(row.appointmentId);
    }

    const acc = getOrCreate(row.professionalId, row.professionalName);

    switch (row.status) {
      case "FINISHED":
        acc.finishedCount += 1;
        totalFinished += 1;
        break;
      case "IN_PROGRESS":
        acc.inProgressCount += 1;
        totalInProgress += 1;
        break;
      case "WAITING":
      case "CALLED":
        acc.waitingCount += 1;
        totalWaiting += 1;
        break;
      case "NO_SHOW":
        acc.noShowCount += 1;
        totalNoShow += 1;
        break;
      case "CANCELLED":
        acc.cancelledCount += 1;
        totalCancelled += 1;
        break;
    }

    const waitEnd = row.startedAt ?? row.calledAt;
    if (waitEnd !== null) {
      const waitMs = waitEnd.getTime() - row.checkedInAt.getTime();
      if (waitMs >= 0) {
        const waitMinutes = waitMs / 60_000;
        acc.waitMinutesSum += waitMinutes;
        acc.waitMinutesSamples += 1;
        totalWaitMinutesSum += waitMinutes;
        totalWaitMinutesSamples += 1;
      }
    }

    const consultStart = row.startedAt ?? row.calledAt;
    if (row.finishedAt !== null && consultStart !== null) {
      const consultMs = row.finishedAt.getTime() - consultStart.getTime();
      if (consultMs >= 0) {
        const consultMinutes = consultMs / 60_000;
        acc.consultationMinutesSum += consultMinutes;
        acc.consultationMinutesSamples += 1;
        totalConsultationMinutesSum += consultMinutes;
        totalConsultationMinutesSamples += 1;
      }
    }
  }

  for (const appt of unencounteredAppointmentRows) {
    if (encounteredAppointmentIds.has(appt.appointmentId)) {
      continue;
    }

    const acc = getOrCreate(appt.professionalId, appt.professionalName);
    if (appt.status === "NO_SHOW") {
      acc.noShowCount += 1;
      totalNoShow += 1;
    } else if (appt.status === "CANCELLED") {
      acc.cancelledCount += 1;
      totalCancelled += 1;
    }
  }

  const professionalRows: ProfessionalDailyOperationalRow[] = Array.from(byProfessional.values())
    .sort((a, b) => a.professionalName.localeCompare(b.professionalName, "pt-BR"))
    .map((acc) => ({
      professionalId: acc.professionalId,
      professionalName: acc.professionalName,
      finishedCount: acc.finishedCount,
      inProgressCount: acc.inProgressCount,
      waitingCount: acc.waitingCount,
      noShowCount: acc.noShowCount,
      cancelledCount: acc.cancelledCount,
      avgWaitMinutes: computeRoundedAverage(acc.waitMinutesSum, acc.waitMinutesSamples),
      avgConsultationMinutes: computeRoundedAverage(
        acc.consultationMinutesSum,
        acc.consultationMinutesSamples,
      ),
    }));

  return {
    dateBahia,
    professionals: professionalRows,
    totals: {
      finishedCount: totalFinished,
      inProgressCount: totalInProgress,
      waitingCount: totalWaiting,
      noShowCount: totalNoShow,
      cancelledCount: totalCancelled,
      avgWaitMinutes: computeRoundedAverage(totalWaitMinutesSum, totalWaitMinutesSamples),
      avgConsultationMinutes: computeRoundedAverage(
        totalConsultationMinutesSum,
        totalConsultationMinutesSamples,
      ),
    },
  };
}

/**
 * Escapes a CSV cell value for Brazilian Excel (`;` delimiter) and neutralizes
 * CSV formula injection payloads starting with `=`, `+`, `-`, or `@`.
 */
export function escapeCsvCell(value: string | number | null): string {
  if (value === null) {
    return "";
  }
  if (typeof value === "number") {
    return String(value);
  }

  const sanitized = CSV_FORMULA_PREFIX_REGEX.test(value) ? `'${value}` : value;
  const needsQuotes =
    sanitized.includes(";") ||
    sanitized.includes('"') ||
    sanitized.includes("\n") ||
    sanitized.includes("\r");

  if (!needsQuotes) {
    return sanitized;
  }

  return `"${sanitized.replaceAll('"', '""')}"`;
}

/**
 * Formats a `DailyOperationalReport` as an Excel-friendly Brazilian CSV
 * with UTF-8 BOM (`\uFEFF`), semicolon (`;`) delimiter, Portuguese headers,
 * and CSV formula-injection protection.
 */
export function formatDailyReportCsv(report: DailyOperationalReport): string {
  const lines: string[] = [CSV_HEADERS.join(";")];

  for (const row of report.professionals) {
    lines.push(
      [
        escapeCsvCell(row.professionalName),
        escapeCsvCell(row.finishedCount),
        escapeCsvCell(row.inProgressCount),
        escapeCsvCell(row.waitingCount),
        escapeCsvCell(row.noShowCount),
        escapeCsvCell(row.cancelledCount),
        escapeCsvCell(row.avgWaitMinutes),
        escapeCsvCell(row.avgConsultationMinutes),
      ].join(";"),
    );
  }

  lines.push(
    [
      escapeCsvCell("Total da Clínica"),
      escapeCsvCell(report.totals.finishedCount),
      escapeCsvCell(report.totals.inProgressCount),
      escapeCsvCell(report.totals.waitingCount),
      escapeCsvCell(report.totals.noShowCount),
      escapeCsvCell(report.totals.cancelledCount),
      escapeCsvCell(report.totals.avgWaitMinutes),
      escapeCsvCell(report.totals.avgConsultationMinutes),
    ].join(";"),
  );

  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

/**
 * Generates the daily operational report CSV for `ADMIN` users and records a
 * fail-closed `REPORT_EXPORTED` audit event before returning the payload.
 */
export async function exportDailyOperationalReportCsv(
  scope: TenantScope,
  actor: AuthActor,
  options: DailyReportOptions,
  clientMeta: RequestClientMetadata,
  now: Date = new Date(),
): Promise<ExportedDailyReportCsv> {
  assertAuthorized(actor, "audit_logs", "export");
  assertAuthorized(actor, "clinic_config", "read");

  const report = await getDailyOperationalReport(scope, actor, options, now);
  const csv = formatDailyReportCsv(report);
  const filename = `clinica-chang-resumo-${report.dateBahia}.csv`;

  await scope.run((tx) =>
    recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "REPORT_EXPORTED",
      resourceType: "clinic_config",
      resourceId: null,
      patientId: null,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: {
        reportType: "DAILY_OPERATIONAL",
        format: "csv",
        dateBahia: report.dateBahia,
        professionalCount: report.professionals.length,
      },
    }),
  );

  return { report, csv, filename };
}
