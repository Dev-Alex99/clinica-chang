import { and, asc, eq, gte, lte } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { z } from "zod";
import {
  professionals,
  SCHEDULE_BLOCK_TYPES,
  scheduleBlocks,
  users,
} from "@/db/schema";
import type { ScheduleBlockType } from "@/db/schema";
import type { TenantScope } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { assertAuthorized } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { timeStringToMinutes } from "@/lib/schedules/schedule-service";

const CLINIC_WIDE_LABEL_PT = "Toda a Clínica" as const;
const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const TIME_HH_MM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

const uuidSchema = z.string().uuid("Identificador UUID inválido.");

function isValidCalendarDate(dateStr: string): boolean {
  if (!DATE_ONLY_REGEX.test(dateStr)) {
    return false;
  }
  const parts = dateStr.split("-");
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  const probe = new Date(Date.UTC(year, month - 1, day));
  return (
    probe.getUTCFullYear() === year &&
    probe.getUTCMonth() === month - 1 &&
    probe.getUTCDate() === day
  );
}

const dateOnlySchema = z
  .string()
  .regex(DATE_ONLY_REGEX, "Data deve estar no formato AAAA-MM-DD.")
  .refine(isValidCalendarDate, {
    message: "Data de calendário inválida.",
  });

const timeHhMmSchema = z
  .string()
  .regex(TIME_HH_MM_REGEX, "Horário deve estar no formato HH:MM.");

function resolveActorRole(actor: AuthActor): string | null {
  return actor.activeRole ?? actor.roles[0] ?? null;
}

export const listScheduleBlocksQuerySchema = z
  .object({
    fromDate: dateOnlySchema.optional(),
    toDate: dateOnlySchema.optional(),
    professionalId: uuidSchema.optional(),
  })
  .strict();

export const createScheduleBlockSchema = z
  .object({
    professionalId: uuidSchema.nullable().optional(),
    startDate: dateOnlySchema,
    endDate: dateOnlySchema,
    startTime: timeHhMmSchema.nullable().optional(),
    endTime: timeHhMmSchema.nullable().optional(),
    blockType: z.enum(SCHEDULE_BLOCK_TYPES).default("UNAVAILABLE"),
    reason: z
      .string()
      .trim()
      .min(1, "O motivo do bloqueio é obrigatório.")
      .max(200, "O motivo do bloqueio deve ter no máximo 200 caracteres."),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.endDate < data.startDate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["endDate"],
        message: "A data final deve ser igual ou posterior à data inicial.",
      });
    }

    const startTime = data.startTime ?? null;
    const endTime = data.endTime ?? null;

    if ((startTime === null) !== (endTime === null)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [startTime === null ? "startTime" : "endTime"],
        message:
          "Informe tanto o horário de início quanto o horário de término para bloqueios parciais.",
      });
      return;
    }

    if (
      startTime !== null &&
      endTime !== null &&
      timeStringToMinutes(endTime) <= timeStringToMinutes(startTime)
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["endTime"],
        message: "O horário de término deve ser posterior ao horário de início.",
      });
    }
  });

export const scheduleBlockEntryIdParamSchema = z
  .object({
    id: uuidSchema,
  })
  .strict();

export type ListScheduleBlocksQueryInput = z.input<typeof listScheduleBlocksQuerySchema>;
export type CreateScheduleBlockInput = z.input<typeof createScheduleBlockSchema>;

/**
 * Typed 404 Not Found error raised when a calendar schedule block ID does not exist.
 */
export class CalendarScheduleBlockNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "SCHEDULE_BLOCK_NOT_FOUND" as const;
  public readonly scheduleBlockId: string;
  public readonly userMessagePtBr: string;

  constructor(scheduleBlockId: string) {
    super(`Schedule block ${scheduleBlockId} not found`);
    this.name = "CalendarScheduleBlockNotFoundError";
    this.scheduleBlockId = scheduleBlockId;
    this.userMessagePtBr = "Bloqueio de agenda não encontrado.";
  }
}

/**
 * Typed 422 Unprocessable Entity error for domain-level schedule block validation failures.
 */
export class CalendarScheduleBlockValidationError extends Error {
  public readonly statusCode = 422 as const;
  public readonly code = "VALIDATION_ERROR" as const;
  public readonly userMessagePtBr: string;

  constructor(message: string, userMessagePtBr: string) {
    super(message);
    this.name = "CalendarScheduleBlockValidationError";
    this.userMessagePtBr = userMessagePtBr;
  }
}

export interface ScheduleBlockItem {
  readonly id: string;
  readonly professionalId: string | null;
  readonly professionalName: string;
  readonly startDate: string;
  readonly endDate: string;
  readonly startTime: string | null;
  readonly endTime: string | null;
  readonly blockType: ScheduleBlockType;
  readonly reason: string;
  readonly createdByUserId: string;
  readonly createdAt: string;
}

/**
 * Lists calendar schedule blocks (holidays, vacations, unavailability, maintenance)
 * optionally filtered by date range overlap (`fromDate`, `toDate`) and `professionalId`.
 * Readable by `SECRETARY`, `ADMIN`, `DOCTOR`, and `PSYCHOLOGIST`.
 */
export async function listScheduleBlocks(
  scope: TenantScope,
  actor: AuthActor,
  rawQuery: ListScheduleBlocksQueryInput = {},
): Promise<ScheduleBlockItem[]> {
  assertAuthorized(actor, "appointments", "read");

  const query = listScheduleBlocksQuerySchema.parse(rawQuery);
  const conditions: SQL[] = [];

  if (query.fromDate !== undefined) {
    conditions.push(gte(scheduleBlocks.endDate, query.fromDate));
  }
  if (query.toDate !== undefined) {
    conditions.push(lte(scheduleBlocks.startDate, query.toDate));
  }
  if (query.professionalId !== undefined) {
    conditions.push(eq(scheduleBlocks.professionalId, query.professionalId));
  }

  const rows = await scope.run((tx) =>
    tx
      .select({
        id: scheduleBlocks.id,
        professionalId: scheduleBlocks.professionalId,
        professionalName: users.fullName,
        startDate: scheduleBlocks.startDate,
        endDate: scheduleBlocks.endDate,
        startTime: scheduleBlocks.startTime,
        endTime: scheduleBlocks.endTime,
        blockType: scheduleBlocks.blockType,
        reason: scheduleBlocks.reason,
        createdByUserId: scheduleBlocks.createdByUserId,
        createdAt: scheduleBlocks.createdAt,
      })
      .from(scheduleBlocks)
      .leftJoin(professionals, eq(scheduleBlocks.professionalId, professionals.id))
      .leftJoin(users, eq(professionals.userId, users.id))
      .where(conditions.length > 0 ? and(...conditions) : undefined)
      .orderBy(
        asc(scheduleBlocks.startDate),
        asc(scheduleBlocks.startTime),
        asc(scheduleBlocks.createdAt),
      ),
  );

  return rows.map((row) => ({
    id: row.id,
    professionalId: row.professionalId,
    professionalName:
      row.professionalId === null
        ? CLINIC_WIDE_LABEL_PT
        : (row.professionalName ?? "Profissional"),
    startDate: row.startDate,
    endDate: row.endDate,
    startTime: row.startTime,
    endTime: row.endTime,
    blockType: row.blockType,
    reason: row.reason,
    createdByUserId: row.createdByUserId,
    createdAt: row.createdAt.toISOString(),
  }));
}

/**
 * Creates a clinic-wide (`professionalId: null`) or professional-specific schedule block
 * inside a transaction with fail-closed `SCHEDULE_BLOCK_CREATED` audit logging.
 * Allowed for `SECRETARY` and `ADMIN` only.
 */
export async function createScheduleBlock(
  scope: TenantScope,
  actor: AuthActor,
  rawInput: CreateScheduleBlockInput,
  clientMeta?: RequestClientMetadata,
): Promise<ScheduleBlockItem> {
  assertAuthorized(actor, "appointments", "update");

  const parsed = createScheduleBlockSchema.parse(rawInput);
  const professionalId = parsed.professionalId ?? null;
  const startTime = parsed.startTime ?? null;
  const endTime = parsed.endTime ?? null;

  return scope.run(async (tx) => {
    let professionalName: string = CLINIC_WIDE_LABEL_PT;

    if (professionalId !== null) {
      const [profRow] = await tx
        .select({
          id: professionals.id,
          fullName: users.fullName,
        })
        .from(professionals)
        .innerJoin(users, eq(professionals.userId, users.id))
        .where(eq(professionals.id, professionalId))
        .limit(1);

      if (profRow === undefined) {
        throw new CalendarScheduleBlockValidationError(
          `Professional ${professionalId} not found`,
          "Profissional não encontrado.",
        );
      }

      professionalName = profRow.fullName;
    }

    const [created] = await tx
      .insert(scheduleBlocks)
      .values({
        id: generateUuidV7(),
        professionalId,
        startDate: parsed.startDate,
        endDate: parsed.endDate,
        startTime,
        endTime,
        blockType: parsed.blockType,
        reason: parsed.reason,
        createdByUserId: actor.userId,
      })
      .returning();

    if (created === undefined) {
      throw new Error("Schedule block insert returned no row");
    }

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "SCHEDULE_BLOCK_CREATED",
      resourceType: "schedule_block",
      resourceId: created.id,
      patientId: null,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        professionalId: created.professionalId,
        startDate: created.startDate,
        endDate: created.endDate,
        startTime: created.startTime,
        endTime: created.endTime,
        blockType: created.blockType,
      },
    });

    return {
      id: created.id,
      professionalId: created.professionalId,
      professionalName,
      startDate: created.startDate,
      endDate: created.endDate,
      startTime: created.startTime,
      endTime: created.endTime,
      blockType: created.blockType,
      reason: created.reason,
      createdByUserId: created.createdByUserId,
      createdAt: created.createdAt.toISOString(),
    };
  });
}

/**
 * Deletes a calendar schedule block by ID inside a transaction with fail-closed
 * `SCHEDULE_BLOCK_DELETED` audit logging. Raises 404 if missing.
 * Allowed for `SECRETARY` and `ADMIN` only.
 */
export async function deleteScheduleBlock(
  scope: TenantScope,
  actor: AuthActor,
  rawId: string,
  clientMeta?: RequestClientMetadata,
): Promise<ScheduleBlockItem> {
  assertAuthorized(actor, "appointments", "delete");

  const { id } = scheduleBlockEntryIdParamSchema.parse({ id: rawId });

  return scope.run(async (tx) => {
    const [deleted] = await tx
      .delete(scheduleBlocks)
      .where(eq(scheduleBlocks.id, id))
      .returning();

    if (deleted === undefined) {
      throw new CalendarScheduleBlockNotFoundError(id);
    }

    let professionalName: string = CLINIC_WIDE_LABEL_PT;
    if (deleted.professionalId !== null) {
      const [profRow] = await tx
        .select({ fullName: users.fullName })
        .from(professionals)
        .innerJoin(users, eq(professionals.userId, users.id))
        .where(eq(professionals.id, deleted.professionalId))
        .limit(1);
      professionalName = profRow?.fullName ?? "Profissional";
    }

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "SCHEDULE_BLOCK_DELETED",
      resourceType: "schedule_block",
      resourceId: deleted.id,
      patientId: null,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        professionalId: deleted.professionalId,
        startDate: deleted.startDate,
        endDate: deleted.endDate,
        startTime: deleted.startTime,
        endTime: deleted.endTime,
        blockType: deleted.blockType,
      },
    });

    return {
      id: deleted.id,
      professionalId: deleted.professionalId,
      professionalName,
      startDate: deleted.startDate,
      endDate: deleted.endDate,
      startTime: deleted.startTime,
      endTime: deleted.endTime,
      blockType: deleted.blockType,
      reason: deleted.reason,
      createdByUserId: deleted.createdByUserId,
      createdAt: deleted.createdAt.toISOString(),
    };
  });
}
