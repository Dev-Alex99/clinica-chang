import { and, asc, eq, gte, inArray, isNull, lte, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import type { AppDatabase } from "@/db";
import {
  appointments,
  patients,
  professionals,
  professionalSchedules,
  professionalSpecialties,
  rooms,
  scheduleBlocks,
  specialties,
  users,
} from "@/db/schema";
import type { AppointmentStatus, AppointmentType, ScheduleBlockType } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import {
  CLINIC_TIMEZONE,
  formatDateInClinicTimezone,
} from "@/lib/appointments/appointment-schemas";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { assertAuthorized, AuthorizationError } from "@/lib/auth/rbac";
import { hasRole } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";

const BAHIA_UTC_OFFSET = "-03:00" as const;
const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const TIME_HH_MM_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

const DEFAULT_SLOT_DURATION_MINUTES = 30;
const DEFAULT_DAY_WINDOWS: readonly {
  readonly startTime: string;
  readonly endTime: string;
  readonly slotDurationMinutes: number;
}[] = [
  { startTime: "08:00", endTime: "12:00", slotDurationMinutes: DEFAULT_SLOT_DURATION_MINUTES },
  { startTime: "14:00", endTime: "17:30", slotDurationMinutes: DEFAULT_SLOT_DURATION_MINUTES },
];

const WEEKDAY_SHORT_LABELS_PT: Readonly<Record<number, string>> = {
  0: "Dom",
  1: "Seg",
  2: "Ter",
  3: "Qua",
  4: "Qui",
  5: "Sex",
  6: "Sáb",
};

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

export function timeStringToMinutes(timeStr: string): number {
  const normalized = timeStr.slice(0, 5);
  const parts = normalized.split(":");
  const hours = Number(parts[0]);
  const minutes = Number(parts[1]);
  return hours * 60 + minutes;
}

export function minutesToTimeString(totalMinutes: number): string {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

function normalizeDbTime(dbTime: string): string {
  return dbTime.slice(0, 5);
}

function getDayOfWeekForDate(dateStr: string): number {
  return new Date(`${dateStr}T12:00:00${BAHIA_UTC_OFFSET}`).getUTCDay();
}

function addDaysToDateString(dateStr: string, deltaDays: number): string {
  const parts = dateStr.split("-");
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  const d = new Date(Date.UTC(year, month - 1, day + deltaDays));
  const y = String(d.getUTCFullYear()).padStart(4, "0");
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
}

function formatDayLabelPt(dateStr: string, dayOfWeek: number): string {
  const weekday = WEEKDAY_SHORT_LABELS_PT[dayOfWeek] ?? "";
  const parts = dateStr.split("-");
  const month = parts[1] ?? "01";
  const day = parts[2] ?? "01";
  return `${weekday}, ${day}/${month}`;
}

function buildClinicDateFromDateAndTime(dateStr: string, timeHhMm: string): Date {
  return new Date(`${dateStr}T${timeHhMm}:00${BAHIA_UTC_OFFSET}`);
}

function resolveActorRole(actor: AuthActor): string | null {
  return actor.activeRole ?? actor.roles[0] ?? null;
}

function resolvePatientDisplayName(fullName: string, socialName: string | null): string {
  if (socialName !== null && socialName.trim().length > 0) {
    return socialName.trim();
  }
  return fullName;
}

export const scheduleBlockInputSchema = z
  .object({
    dayOfWeek: z
      .number()
      .int("Dia da semana deve ser um número inteiro.")
      .min(0, "Dia da semana deve estar entre 0 (Domingo) e 6 (Sábado).")
      .max(6, "Dia da semana deve estar entre 0 (Domingo) e 6 (Sábado)."),
    startTime: z
      .string()
      .regex(TIME_HH_MM_REGEX, "Horário de início deve estar no formato HH:MM."),
    endTime: z
      .string()
      .regex(TIME_HH_MM_REGEX, "Horário de término deve estar no formato HH:MM."),
    slotDurationMinutes: z
      .number()
      .int("Duração do atendimento deve ser um número inteiro em minutos.")
      .min(10, "A duração mínima por horário é de 10 minutos.")
      .max(120, "A duração máxima por horário é de 120 minutos.")
      .default(DEFAULT_SLOT_DURATION_MINUTES),
    roomId: uuidSchema.nullable().optional(),
    specialtyId: uuidSchema.nullable().optional(),
  })
  .strict()
  .superRefine((block, ctx) => {
    if (timeStringToMinutes(block.endTime) <= timeStringToMinutes(block.startTime)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["endTime"],
        message: "O horário de término deve ser posterior ao horário de início.",
      });
    }
  });

export const saveProfessionalSchedulesSchema = z
  .object({
    professionalId: uuidSchema,
    blocks: z.array(scheduleBlockInputSchema),
  })
  .strict()
  .superRefine((data, ctx) => {
    const blocksByDay = new Map<
      number,
      Array<{ readonly start: number; readonly end: number; readonly index: number }>
    >();

    data.blocks.forEach((block, index) => {
      const start = timeStringToMinutes(block.startTime);
      const end = timeStringToMinutes(block.endTime);
      const existingList = blocksByDay.get(block.dayOfWeek) ?? [];

      for (const existing of existingList) {
        if (start < existing.end && end > existing.start) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["blocks", index],
            message: "Existem blocos de horário sobrepostos no mesmo dia da semana.",
          });
          break;
        }
      }

      existingList.push({ start, end, index });
      blocksByDay.set(block.dayOfWeek, existingList);
    });
  });

export const listSchedulesQuerySchema = z
  .object({
    professionalId: uuidSchema.optional(),
  })
  .strict();

export const scheduleBlockIdParamSchema = z
  .object({
    id: uuidSchema,
  })
  .strict();

export const slotsQuerySchema = z
  .object({
    date: dateOnlySchema.optional(),
    professionalId: uuidSchema.optional(),
    mode: z.enum(["day", "week"]).optional(),
  })
  .strict();

export type ScheduleBlockInput = z.input<typeof scheduleBlockInputSchema>;
export type SaveProfessionalSchedulesInput = z.input<typeof saveProfessionalSchedulesSchema>;
export type ListSchedulesQueryInput = z.input<typeof listSchedulesQuerySchema>;
export type SlotsQueryInput = z.input<typeof slotsQuerySchema>;

/**
 * Typed 404 Not Found error raised when a professional schedule block ID does not exist.
 */
export class ScheduleBlockNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "SCHEDULE_BLOCK_NOT_FOUND" as const;
  public readonly scheduleBlockId: string;
  public readonly userMessagePtBr: string;

  constructor(scheduleBlockId: string) {
    super(`Professional schedule block ${scheduleBlockId} not found`);
    this.name = "ScheduleBlockNotFoundError";
    this.scheduleBlockId = scheduleBlockId;
    this.userMessagePtBr = "Bloco de horário não encontrado.";
  }
}

/**
 * Typed 422 Unprocessable Entity error for domain-level schedule validation failures.
 */
export class ScheduleValidationError extends Error {
  public readonly statusCode = 422 as const;
  public readonly code = "VALIDATION_ERROR" as const;
  public readonly userMessagePtBr: string;

  constructor(message: string, userMessagePtBr: string) {
    super(message);
    this.name = "ScheduleValidationError";
    this.userMessagePtBr = userMessagePtBr;
  }
}

export interface ProfessionalScheduleBlockItem {
  readonly id: string;
  readonly professionalId: string;
  readonly dayOfWeek: number;
  readonly startTime: string;
  readonly endTime: string;
  readonly slotDurationMinutes: number;
  readonly roomId: string | null;
  readonly roomName: string | null;
  readonly specialtyId: string | null;
  readonly specialtyName: string | null;
  readonly isActive: boolean;
}

export interface SlotAppointmentItem {
  readonly id: string;
  readonly patientId: string;
  readonly patientDisplayName: string;
  readonly professionalId: string;
  readonly specialtyId: string;
  readonly specialtyName: string;
  readonly roomId: string | null;
  readonly roomName: string | null;
  readonly scheduledStart: string;
  readonly scheduledEnd: string;
  readonly startLabel: string;
  readonly endLabel: string;
  readonly appointmentType: AppointmentType;
  readonly status: AppointmentStatus;
  readonly isWalkIn: boolean;
  readonly isEncaixe: boolean;
  readonly notes: string | null;
  readonly version: number;
}

export interface DaySlotItem {
  readonly startIso: string;
  readonly endIso: string;
  readonly startLabel: string;
  readonly endLabel: string;
  readonly roomId: string | null;
  readonly status: "FREE" | "OCCUPIED" | "BLOCKED";
  readonly blockedReason: string | null;
  readonly blockType: ScheduleBlockType | null;
  readonly appointments: readonly SlotAppointmentItem[];
}

export interface ProfessionalDaySlotGrid {
  readonly professionalId: string;
  readonly professionalName: string;
  readonly councilLabel: string;
  readonly defaultSpecialtyId: string | null;
  readonly defaultSpecialtyName: string | null;
  readonly defaultRoomId: string | null;
  readonly defaultRoomName: string | null;
  readonly worksToday: boolean;
  readonly blockedReason: string | null;
  readonly blockType: ScheduleBlockType | null;
  readonly isDefaultSchedule: boolean;
  readonly slotDurationMinutes: number;
  readonly totalSlots: number;
  readonly bookedSlots: number;
  readonly freeSlots: number;
  readonly slots: readonly DaySlotItem[];
  readonly offGridAppointments: readonly SlotAppointmentItem[];
}

export interface DaySlotsGridResult {
  readonly date: string;
  readonly dayOfWeek: number;
  readonly timezone: typeof CLINIC_TIMEZONE;
  readonly professionals: readonly ProfessionalDaySlotGrid[];
}

export interface WeekOccupancyProfessionalSummary {
  readonly professionalId: string;
  readonly professionalName: string;
  readonly worksToday: boolean;
  readonly blockedReason: string | null;
  readonly blockType: ScheduleBlockType | null;
  readonly totalSlots: number;
  readonly bookedSlots: number;
  readonly freeSlots: number;
}

export interface WeekOccupancyDay {
  readonly date: string;
  readonly dayOfWeek: number;
  readonly label: string;
  readonly professionals: readonly WeekOccupancyProfessionalSummary[];
}

export interface WeekOccupancyResult {
  readonly weekStart: string;
  readonly weekEnd: string;
  readonly timezone: typeof CLINIC_TIMEZONE;
  readonly days: readonly WeekOccupancyDay[];
}

interface InternalProfessionalRow {
  readonly id: string;
  readonly professionalName: string;
  readonly councilType: string;
  readonly councilNumber: string;
  readonly councilUf: string;
  readonly defaultRoomId: string | null;
  readonly defaultRoomName: string | null;
}

interface InternalScheduleBlock {
  readonly professionalId: string;
  readonly dayOfWeek: number;
  readonly startTime: string;
  readonly endTime: string;
  readonly slotDurationMinutes: number;
  readonly roomId: string | null;
}

interface InternalCalendarBlock {
  readonly professionalId: string | null;
  readonly startDate: string;
  readonly endDate: string;
  readonly startTime: string | null;
  readonly endTime: string | null;
  readonly blockType: ScheduleBlockType;
  readonly reason: string;
}

interface InternalAppointmentRow {
  readonly id: string;
  readonly patientId: string;
  readonly patientFullName: string;
  readonly patientSocialName: string | null;
  readonly professionalId: string;
  readonly specialtyId: string;
  readonly specialtyName: string;
  readonly roomId: string | null;
  readonly roomName: string | null;
  readonly scheduledStart: Date;
  readonly scheduledEnd: Date;
  readonly appointmentType: AppointmentType;
  readonly status: AppointmentStatus;
  readonly notesReception: string | null;
  readonly version: number;
}

function formatTimeInClinicTimezone(date: Date): string {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: CLINIC_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);
}

function resolveScopedProfessionalIdForRead(
  actor: AuthActor,
  requestedProfessionalId: string | undefined,
): string | undefined {
  const canReadAll = hasRole(actor, "SECRETARY") || hasRole(actor, "ADMIN");
  if (canReadAll) {
    assertAuthorized(actor, "appointments", "read");
    return requestedProfessionalId;
  }

  if (requestedProfessionalId !== undefined) {
    assertAuthorized(actor, "appointments", "read", {
      recordOwnerProfessionalId: requestedProfessionalId,
    });
    return requestedProfessionalId;
  }

  assertAuthorized(actor, "appointments", "read", {
    recordOwnerProfessionalId: actor.professionalId,
  });
  if (actor.professionalId === null) {
    throw new AuthorizationError({
      actorId: actor.userId,
      resource: "appointments",
      action: "read",
    });
  }
  return actor.professionalId;
}

function buildProfessionalDayGrid(params: {
  readonly dateStr: string;
  readonly dayOfWeek: number;
  readonly professional: InternalProfessionalRow;
  readonly defaultSpecialty: { readonly id: string; readonly namePt: string } | null;
  readonly allBlocksForProfessional: readonly InternalScheduleBlock[];
  readonly dayCalendarBlocks: readonly InternalCalendarBlock[];
  readonly dayAppointments: readonly InternalAppointmentRow[];
}): ProfessionalDaySlotGrid {
  const {
    dateStr,
    dayOfWeek,
    professional,
    defaultSpecialty,
    allBlocksForProfessional,
    dayCalendarBlocks,
    dayAppointments,
  } = params;

  const isDefaultSchedule = allBlocksForProfessional.length === 0;
  const configuredTodayBlocks = allBlocksForProfessional
    .filter((block) => block.dayOfWeek === dayOfWeek)
    .sort((a, b) => timeStringToMinutes(a.startTime) - timeStringToMinutes(b.startTime));

  const fullDayBlock = dayCalendarBlocks.find((block) => block.startTime === null);
  const partialDayBlocks = dayCalendarBlocks.filter(
    (
      block,
    ): block is InternalCalendarBlock & {
      readonly startTime: string;
      readonly endTime: string;
    } => block.startTime !== null && block.endTime !== null,
  );

  const scheduledToWorkToday = isDefaultSchedule || configuredTodayBlocks.length > 0;
  const worksToday = fullDayBlock === undefined && scheduledToWorkToday;
  const blockedReason = fullDayBlock?.reason ?? null;
  const blockType = fullDayBlock?.blockType ?? null;

  const effectiveBlocks: readonly {
    readonly startTime: string;
    readonly endTime: string;
    readonly slotDurationMinutes: number;
    readonly roomId: string | null;
  }[] =
    fullDayBlock !== undefined
      ? []
      : isDefaultSchedule
        ? DEFAULT_DAY_WINDOWS.map((window) => ({
            startTime: window.startTime,
            endTime: window.endTime,
            slotDurationMinutes: window.slotDurationMinutes,
            roomId: professional.defaultRoomId,
          }))
        : configuredTodayBlocks.map((block) => ({
            startTime: block.startTime,
            endTime: block.endTime,
            slotDurationMinutes: block.slotDurationMinutes,
            roomId: block.roomId ?? professional.defaultRoomId,
          }));

  const slotDurationMinutes =
    effectiveBlocks[0]?.slotDurationMinutes ??
    allBlocksForProfessional[0]?.slotDurationMinutes ??
    DEFAULT_SLOT_DURATION_MINUTES;

  interface MutableSlot {
    readonly startMs: number;
    readonly endMs: number;
    readonly startIso: string;
    readonly endIso: string;
    readonly startLabel: string;
    readonly endLabel: string;
    readonly roomId: string | null;
    readonly appointments: SlotAppointmentItem[];
  }

  const mutableSlots: MutableSlot[] = [];

  for (const block of effectiveBlocks) {
    const blockStartMin = timeStringToMinutes(block.startTime);
    const blockEndMin = timeStringToMinutes(block.endTime);
    const step = block.slotDurationMinutes;

    for (let cursor = blockStartMin; cursor + step <= blockEndMin; cursor += step) {
      const startLabel = minutesToTimeString(cursor);
      const endLabel = minutesToTimeString(cursor + step);
      const startDate = buildClinicDateFromDateAndTime(dateStr, startLabel);
      const endDate = buildClinicDateFromDateAndTime(dateStr, endLabel);

      mutableSlots.push({
        startMs: startDate.getTime(),
        endMs: endDate.getTime(),
        startIso: startDate.toISOString(),
        endIso: endDate.toISOString(),
        startLabel,
        endLabel,
        roomId: block.roomId,
        appointments: [],
      });
    }
  }

  const offGridAppointments: SlotAppointmentItem[] = [];

  for (const appt of dayAppointments) {
    const apptStartMs = appt.scheduledStart.getTime();
    const apptEndMs = appt.scheduledEnd.getTime();

    // Prefer exact start-time match, then fallback to first overlapping slot.
    let matchedSlot = mutableSlots.find((slot) => slot.startMs === apptStartMs);
    let exactMatch = matchedSlot !== undefined;

    if (matchedSlot === undefined) {
      matchedSlot = mutableSlots.find(
        (slot) => apptStartMs < slot.endMs && apptEndMs > slot.startMs,
      );
      exactMatch = false;
    }

    const baseItem: Omit<SlotAppointmentItem, "isEncaixe"> = {
      id: appt.id,
      patientId: appt.patientId,
      patientDisplayName: resolvePatientDisplayName(
        appt.patientFullName,
        appt.patientSocialName,
      ),
      professionalId: appt.professionalId,
      specialtyId: appt.specialtyId,
      specialtyName: appt.specialtyName,
      roomId: appt.roomId,
      roomName: appt.roomName,
      scheduledStart: appt.scheduledStart.toISOString(),
      scheduledEnd: appt.scheduledEnd.toISOString(),
      startLabel: formatTimeInClinicTimezone(appt.scheduledStart),
      endLabel: formatTimeInClinicTimezone(appt.scheduledEnd),
      appointmentType: appt.appointmentType,
      status: appt.status,
      isWalkIn: appt.appointmentType === "WALK_IN",
      notes: appt.notesReception,
      version: appt.version,
    };

    if (matchedSlot !== undefined) {
      const isEncaixe =
        appt.appointmentType === "WALK_IN" ||
        !exactMatch ||
        matchedSlot.appointments.length > 0;
      matchedSlot.appointments.push({
        ...baseItem,
        isEncaixe,
      });
    } else {
      offGridAppointments.push({
        ...baseItem,
        isEncaixe: true,
      });
    }
  }

  const slots: DaySlotItem[] = mutableSlots.map((slot) => {
    const slotStartMin = timeStringToMinutes(slot.startLabel);
    const slotEndMin = timeStringToMinutes(slot.endLabel);
    const overlappingBlock = partialDayBlocks.find(
      (block) =>
        slotStartMin < timeStringToMinutes(block.endTime) &&
        slotEndMin > timeStringToMinutes(block.startTime),
    );

    if (slot.appointments.length > 0) {
      return {
        startIso: slot.startIso,
        endIso: slot.endIso,
        startLabel: slot.startLabel,
        endLabel: slot.endLabel,
        roomId: slot.roomId,
        status: "OCCUPIED",
        blockedReason: overlappingBlock?.reason ?? null,
        blockType: overlappingBlock?.blockType ?? null,
        appointments: slot.appointments,
      };
    }

    if (overlappingBlock !== undefined) {
      return {
        startIso: slot.startIso,
        endIso: slot.endIso,
        startLabel: slot.startLabel,
        endLabel: slot.endLabel,
        roomId: slot.roomId,
        status: "BLOCKED",
        blockedReason: overlappingBlock.reason,
        blockType: overlappingBlock.blockType,
        appointments: slot.appointments,
      };
    }

    return {
      startIso: slot.startIso,
      endIso: slot.endIso,
      startLabel: slot.startLabel,
      endLabel: slot.endLabel,
      roomId: slot.roomId,
      status: "FREE",
      blockedReason: null,
      blockType: null,
      appointments: slot.appointments,
    };
  });

  const totalSlots = slots.length;
  const bookedSlots = slots.filter((slot) => slot.status === "OCCUPIED").length;
  const freeSlots = slots.filter((slot) => slot.status === "FREE").length;

  return {
    professionalId: professional.id,
    professionalName: professional.professionalName,
    councilLabel: `${professional.councilType}-${professional.councilUf} ${professional.councilNumber}`,
    defaultSpecialtyId: defaultSpecialty?.id ?? null,
    defaultSpecialtyName: defaultSpecialty?.namePt ?? null,
    defaultRoomId: professional.defaultRoomId,
    defaultRoomName: professional.defaultRoomName,
    worksToday,
    blockedReason,
    blockType,
    isDefaultSchedule,
    slotDurationMinutes,
    totalSlots,
    bookedSlots,
    freeSlots,
    slots,
    offGridAppointments,
  };
}

/**
 * Lists active weekly schedule blocks ordered by `professionalId`, `dayOfWeek`, `startTime`.
 * Allowed for `SECRETARY`, `ADMIN`, `DOCTOR`, and `PSYCHOLOGIST`.
 */
export async function listProfessionalSchedules(
  actor: AuthActor,
  rawQuery: ListSchedulesQueryInput = {},
  db: AppDatabase = getDb(),
): Promise<ProfessionalScheduleBlockItem[]> {
  assertAuthorized(actor, "appointments", "read");

  const query = listSchedulesQuerySchema.parse(rawQuery);
  const conditions = [eq(professionalSchedules.isActive, true)];
  if (query.professionalId !== undefined) {
    conditions.push(eq(professionalSchedules.professionalId, query.professionalId));
  }

  const rows = await db
    .select({
      id: professionalSchedules.id,
      professionalId: professionalSchedules.professionalId,
      dayOfWeek: professionalSchedules.dayOfWeek,
      startTime: professionalSchedules.startTime,
      endTime: professionalSchedules.endTime,
      slotDurationMin: professionalSchedules.slotDurationMin,
      roomId: professionalSchedules.roomId,
      roomName: rooms.namePt,
      specialtyId: professionalSchedules.specialtyId,
      specialtyName: specialties.namePt,
      isActive: professionalSchedules.isActive,
    })
    .from(professionalSchedules)
    .leftJoin(rooms, eq(professionalSchedules.roomId, rooms.id))
    .leftJoin(specialties, eq(professionalSchedules.specialtyId, specialties.id))
    .where(and(...conditions))
    .orderBy(
      asc(professionalSchedules.professionalId),
      asc(professionalSchedules.dayOfWeek),
      asc(professionalSchedules.startTime),
    );

  return rows.map((row) => ({
    id: row.id,
    professionalId: row.professionalId,
    dayOfWeek: row.dayOfWeek,
    startTime: normalizeDbTime(row.startTime),
    endTime: normalizeDbTime(row.endTime),
    slotDurationMinutes: row.slotDurationMin,
    roomId: row.roomId,
    roomName: row.roomName,
    specialtyId: row.specialtyId,
    specialtyName: row.specialtyName,
    isActive: row.isActive,
  }));
}

/**
 * Atomically replaces a professional's active weekly schedule blocks inside a transaction
 * with fail-closed `PROFESSIONAL_SCHEDULE_UPDATED` audit logging.
 * Allowed for `SECRETARY` and `ADMIN`.
 */
export async function saveProfessionalSchedules(
  actor: AuthActor,
  rawInput: SaveProfessionalSchedulesInput,
  clientMeta?: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<ProfessionalScheduleBlockItem[]> {
  assertAuthorized(actor, "appointments", "update");

  const parsed = saveProfessionalSchedulesSchema.parse(rawInput);

  return db.transaction(async (tx) => {
    // Serialize concurrent schedule updates for the same professional.
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${parsed.professionalId}, 1))`,
    );

    const [profRow] = await tx
      .select({ id: professionals.id })
      .from(professionals)
      .where(eq(professionals.id, parsed.professionalId))
      .limit(1);

    if (profRow === undefined) {
      throw new ScheduleValidationError(
        `Professional ${parsed.professionalId} not found`,
        "Profissional não encontrado.",
      );
    }

    await tx
      .delete(professionalSchedules)
      .where(
        and(
          eq(professionalSchedules.professionalId, parsed.professionalId),
          eq(professionalSchedules.isActive, true),
        ),
      );

    if (parsed.blocks.length > 0) {
      const sortedBlocks = [...parsed.blocks].sort((a, b) => {
        if (a.dayOfWeek !== b.dayOfWeek) {
          return a.dayOfWeek - b.dayOfWeek;
        }
        return timeStringToMinutes(a.startTime) - timeStringToMinutes(b.startTime);
      });

      await tx.insert(professionalSchedules).values(
        sortedBlocks.map((block) => ({
          id: generateUuidV7(),
          professionalId: parsed.professionalId,
          dayOfWeek: block.dayOfWeek,
          startTime: block.startTime,
          endTime: block.endTime,
          slotDurationMin: block.slotDurationMinutes,
          roomId: block.roomId ?? null,
          specialtyId: block.specialtyId ?? null,
          isActive: true,
        })),
      );
    }

    const savedRows = await tx
      .select({
        id: professionalSchedules.id,
        professionalId: professionalSchedules.professionalId,
        dayOfWeek: professionalSchedules.dayOfWeek,
        startTime: professionalSchedules.startTime,
        endTime: professionalSchedules.endTime,
        slotDurationMin: professionalSchedules.slotDurationMin,
        roomId: professionalSchedules.roomId,
        roomName: rooms.namePt,
        specialtyId: professionalSchedules.specialtyId,
        specialtyName: specialties.namePt,
        isActive: professionalSchedules.isActive,
      })
      .from(professionalSchedules)
      .leftJoin(rooms, eq(professionalSchedules.roomId, rooms.id))
      .leftJoin(specialties, eq(professionalSchedules.specialtyId, specialties.id))
      .where(
        and(
          eq(professionalSchedules.professionalId, parsed.professionalId),
          eq(professionalSchedules.isActive, true),
        ),
      )
      .orderBy(asc(professionalSchedules.dayOfWeek), asc(professionalSchedules.startTime));

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "PROFESSIONAL_SCHEDULE_UPDATED",
      resourceType: "professional_schedule",
      resourceId: parsed.professionalId,
      patientId: null,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        professionalId: parsed.professionalId,
        blockCount: savedRows.length,
        daysConfigured: [...new Set(savedRows.map((row) => row.dayOfWeek))].sort(
          (a, b) => a - b,
        ),
      },
    });

    return savedRows.map((row) => ({
      id: row.id,
      professionalId: row.professionalId,
      dayOfWeek: row.dayOfWeek,
      startTime: normalizeDbTime(row.startTime),
      endTime: normalizeDbTime(row.endTime),
      slotDurationMinutes: row.slotDurationMin,
      roomId: row.roomId,
      roomName: row.roomName,
      specialtyId: row.specialtyId,
      specialtyName: row.specialtyName,
      isActive: row.isActive,
    }));
  });
}

/**
 * Deletes a single professional schedule block by ID inside a transaction with
 * fail-closed audit logging. Allowed for `SECRETARY` and `ADMIN`.
 */
export async function deleteProfessionalScheduleBlock(
  actor: AuthActor,
  rawId: string,
  clientMeta?: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<ProfessionalScheduleBlockItem> {
  assertAuthorized(actor, "appointments", "delete");

  const { id } = scheduleBlockIdParamSchema.parse({ id: rawId });

  return db.transaction(async (tx) => {
    const [deleted] = await tx
      .delete(professionalSchedules)
      .where(eq(professionalSchedules.id, id))
      .returning();

    if (deleted === undefined) {
      throw new ScheduleBlockNotFoundError(id);
    }

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "PROFESSIONAL_SCHEDULE_DELETED",
      resourceType: "professional_schedule",
      resourceId: deleted.id,
      patientId: null,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        professionalId: deleted.professionalId,
        dayOfWeek: deleted.dayOfWeek,
        startTime: normalizeDbTime(deleted.startTime),
        endTime: normalizeDbTime(deleted.endTime),
      },
    });

    return {
      id: deleted.id,
      professionalId: deleted.professionalId,
      dayOfWeek: deleted.dayOfWeek,
      startTime: normalizeDbTime(deleted.startTime),
      endTime: normalizeDbTime(deleted.endTime),
      slotDurationMinutes: deleted.slotDurationMin,
      roomId: deleted.roomId,
      roomName: null,
      specialtyId: deleted.specialtyId,
      specialtyName: null,
      isActive: deleted.isActive,
    };
  });
}

async function loadProfessionalsAndSchedules(
  db: AppDatabase,
  effectiveProfessionalId: string | undefined,
): Promise<{
  readonly activeProfessionals: readonly InternalProfessionalRow[];
  readonly defaultSpecialtyByProf: ReadonlyMap<
    string,
    { readonly id: string; readonly namePt: string }
  >;
  readonly scheduleBlocksByProf: ReadonlyMap<string, InternalScheduleBlock[]>;
}> {
  const profConditions = [eq(professionals.isActive, true), eq(users.isActive, true)];
  if (effectiveProfessionalId !== undefined) {
    profConditions.push(eq(professionals.id, effectiveProfessionalId));
  }

  const activeProfessionals = await db
    .select({
      id: professionals.id,
      professionalName: users.fullName,
      councilType: professionals.councilType,
      councilNumber: professionals.councilNumber,
      councilUf: professionals.councilUf,
      defaultRoomId: professionals.defaultRoomId,
      defaultRoomName: rooms.namePt,
    })
    .from(professionals)
    .innerJoin(users, eq(professionals.userId, users.id))
    .leftJoin(rooms, eq(professionals.defaultRoomId, rooms.id))
    .where(and(...profConditions))
    .orderBy(asc(users.fullName));

  if (activeProfessionals.length === 0) {
    return {
      activeProfessionals: [],
      defaultSpecialtyByProf: new Map(),
      scheduleBlocksByProf: new Map(),
    };
  }

  const profIds = activeProfessionals.map((prof) => prof.id);

  const [specialtyLinks, scheduleRows] = await Promise.all([
    db
      .select({
        professionalId: professionalSpecialties.professionalId,
        specialtyId: specialties.id,
        specialtyName: specialties.namePt,
        isPrimary: professionalSpecialties.isPrimary,
      })
      .from(professionalSpecialties)
      .innerJoin(specialties, eq(professionalSpecialties.specialtyId, specialties.id))
      .where(
        and(
          inArray(professionalSpecialties.professionalId, profIds),
          eq(specialties.isActive, true),
        ),
      )
      .orderBy(asc(specialties.namePt)),
    db
      .select({
        professionalId: professionalSchedules.professionalId,
        dayOfWeek: professionalSchedules.dayOfWeek,
        startTime: professionalSchedules.startTime,
        endTime: professionalSchedules.endTime,
        slotDurationMin: professionalSchedules.slotDurationMin,
        roomId: professionalSchedules.roomId,
      })
      .from(professionalSchedules)
      .where(
        and(
          inArray(professionalSchedules.professionalId, profIds),
          eq(professionalSchedules.isActive, true),
        ),
      )
      .orderBy(asc(professionalSchedules.dayOfWeek), asc(professionalSchedules.startTime)),
  ]);

  const defaultSpecialtyByProf = new Map<
    string,
    { readonly id: string; readonly namePt: string }
  >();
  for (const link of specialtyLinks) {
    const existing = defaultSpecialtyByProf.get(link.professionalId);
    if (existing === undefined || link.isPrimary) {
      defaultSpecialtyByProf.set(link.professionalId, {
        id: link.specialtyId,
        namePt: link.specialtyName,
      });
    }
  }

  const scheduleBlocksByProf = new Map<string, InternalScheduleBlock[]>();
  for (const row of scheduleRows) {
    const list = scheduleBlocksByProf.get(row.professionalId) ?? [];
    list.push({
      professionalId: row.professionalId,
      dayOfWeek: row.dayOfWeek,
      startTime: normalizeDbTime(row.startTime),
      endTime: normalizeDbTime(row.endTime),
      slotDurationMinutes: row.slotDurationMin,
      roomId: row.roomId,
    });
    scheduleBlocksByProf.set(row.professionalId, list);
  }

  return {
    activeProfessionals,
    defaultSpecialtyByProf,
    scheduleBlocksByProf,
  };
}

/**
 * Generates the smart day slot grid for active professionals on the requested
 * `America/Bahia` calendar date, matching non-cancelled appointments to slots
 * and identifying off-grid / `encaixe` appointments.
 */
export async function getDaySlotsGrid(
  actor: AuthActor,
  rawQuery: { readonly date?: string; readonly professionalId?: string } = {},
  db: AppDatabase = getDb(),
): Promise<DaySlotsGridResult> {
  const parsed = slotsQuerySchema.parse(rawQuery);
  const effectiveProfessionalId = resolveScopedProfessionalIdForRead(
    actor,
    parsed.professionalId,
  );

  const dateStr = parsed.date ?? formatDateInClinicTimezone(new Date());
  const dayOfWeek = getDayOfWeekForDate(dateStr);

  const { activeProfessionals, defaultSpecialtyByProf, scheduleBlocksByProf } =
    await loadProfessionalsAndSchedules(db, effectiveProfessionalId);

  if (activeProfessionals.length === 0) {
    return {
      date: dateStr,
      dayOfWeek,
      timezone: CLINIC_TIMEZONE,
      professionals: [],
    };
  }

  const dayStart = new Date(`${dateStr}T00:00:00.000${BAHIA_UTC_OFFSET}`);
  const dayEnd = new Date(`${dateStr}T23:59:59.999${BAHIA_UTC_OFFSET}`);
  const profIds = activeProfessionals.map((prof) => prof.id);

  const [dayAppointmentRows, dayCalendarBlockRows] = await Promise.all([
    db
      .select({
        id: appointments.id,
        patientId: appointments.patientId,
        patientFullName: patients.fullName,
        patientSocialName: patients.socialName,
        professionalId: appointments.professionalId,
        specialtyId: appointments.specialtyId,
        specialtyName: specialties.namePt,
        roomId: appointments.roomId,
        roomName: rooms.namePt,
        scheduledStart: appointments.scheduledStart,
        scheduledEnd: appointments.scheduledEnd,
        appointmentType: appointments.appointmentType,
        status: appointments.status,
        notesReception: appointments.notesReception,
        version: appointments.version,
      })
      .from(appointments)
      .innerJoin(patients, eq(appointments.patientId, patients.id))
      .innerJoin(specialties, eq(appointments.specialtyId, specialties.id))
      .leftJoin(rooms, eq(appointments.roomId, rooms.id))
      .where(
        and(
          inArray(appointments.professionalId, profIds),
          gte(appointments.scheduledStart, dayStart),
          lte(appointments.scheduledStart, dayEnd),
          ne(appointments.status, "CANCELLED"),
        ),
      )
      .orderBy(asc(appointments.scheduledStart), asc(appointments.createdAt)),
    db
      .select({
        professionalId: scheduleBlocks.professionalId,
        startDate: scheduleBlocks.startDate,
        endDate: scheduleBlocks.endDate,
        startTime: scheduleBlocks.startTime,
        endTime: scheduleBlocks.endTime,
        blockType: scheduleBlocks.blockType,
        reason: scheduleBlocks.reason,
      })
      .from(scheduleBlocks)
      .where(
        and(
          lte(scheduleBlocks.startDate, dateStr),
          gte(scheduleBlocks.endDate, dateStr),
          or(
            isNull(scheduleBlocks.professionalId),
            inArray(scheduleBlocks.professionalId, profIds),
          ),
        ),
      )
      .orderBy(asc(scheduleBlocks.startDate), asc(scheduleBlocks.createdAt)),
  ]);

  const appointmentsByProf = new Map<string, InternalAppointmentRow[]>();
  for (const row of dayAppointmentRows) {
    const list = appointmentsByProf.get(row.professionalId) ?? [];
    list.push(row);
    appointmentsByProf.set(row.professionalId, list);
  }

  const professionalGrids = activeProfessionals.map((professional) =>
    buildProfessionalDayGrid({
      dateStr,
      dayOfWeek,
      professional,
      defaultSpecialty: defaultSpecialtyByProf.get(professional.id) ?? null,
      allBlocksForProfessional: scheduleBlocksByProf.get(professional.id) ?? [],
      dayCalendarBlocks: dayCalendarBlockRows.filter(
        (block) => block.professionalId === null || block.professionalId === professional.id,
      ),
      dayAppointments: appointmentsByProf.get(professional.id) ?? [],
    }),
  );

  return {
    date: dateStr,
    dayOfWeek,
    timezone: CLINIC_TIMEZONE,
    professionals: professionalGrids,
  };
}

/**
 * Computes Monday–Saturday (6 days) occupancy summary for the `America/Bahia`
 * week containing `date`.
 */
export async function getWeekOccupancy(
  actor: AuthActor,
  rawQuery: { readonly date?: string; readonly professionalId?: string } = {},
  db: AppDatabase = getDb(),
): Promise<WeekOccupancyResult> {
  const parsed = slotsQuerySchema.parse(rawQuery);
  const effectiveProfessionalId = resolveScopedProfessionalIdForRead(
    actor,
    parsed.professionalId,
  );

  const anchorDate = parsed.date ?? formatDateInClinicTimezone(new Date());
  const anchorDow = getDayOfWeekForDate(anchorDate);
  const offsetToMonday = anchorDow === 0 ? -6 : 1 - anchorDow;
  const mondayStr = addDaysToDateString(anchorDate, offsetToMonday);
  const saturdayStr = addDaysToDateString(mondayStr, 5);

  const weekDates: Array<{ readonly date: string; readonly dayOfWeek: number; readonly label: string }> =
    [];
  for (let i = 0; i < 6; i += 1) {
    const dStr = addDaysToDateString(mondayStr, i);
    const dow = getDayOfWeekForDate(dStr);
    weekDates.push({
      date: dStr,
      dayOfWeek: dow,
      label: formatDayLabelPt(dStr, dow),
    });
  }

  const { activeProfessionals, defaultSpecialtyByProf, scheduleBlocksByProf } =
    await loadProfessionalsAndSchedules(db, effectiveProfessionalId);

  if (activeProfessionals.length === 0) {
    return {
      weekStart: mondayStr,
      weekEnd: saturdayStr,
      timezone: CLINIC_TIMEZONE,
      days: weekDates.map((d) => ({
        date: d.date,
        dayOfWeek: d.dayOfWeek,
        label: d.label,
        professionals: [],
      })),
    };
  }

  const rangeStart = new Date(`${mondayStr}T00:00:00.000${BAHIA_UTC_OFFSET}`);
  const rangeEnd = new Date(`${saturdayStr}T23:59:59.999${BAHIA_UTC_OFFSET}`);
  const profIds = activeProfessionals.map((prof) => prof.id);

  const [weekAppointments, weekCalendarBlockRows] = await Promise.all([
    db
      .select({
        id: appointments.id,
        patientId: appointments.patientId,
        patientFullName: patients.fullName,
        patientSocialName: patients.socialName,
        professionalId: appointments.professionalId,
        specialtyId: appointments.specialtyId,
        specialtyName: specialties.namePt,
        roomId: appointments.roomId,
        roomName: rooms.namePt,
        scheduledStart: appointments.scheduledStart,
        scheduledEnd: appointments.scheduledEnd,
        appointmentType: appointments.appointmentType,
        status: appointments.status,
        notesReception: appointments.notesReception,
        version: appointments.version,
      })
      .from(appointments)
      .innerJoin(patients, eq(appointments.patientId, patients.id))
      .innerJoin(specialties, eq(appointments.specialtyId, specialties.id))
      .leftJoin(rooms, eq(appointments.roomId, rooms.id))
      .where(
        and(
          inArray(appointments.professionalId, profIds),
          gte(appointments.scheduledStart, rangeStart),
          lte(appointments.scheduledStart, rangeEnd),
          ne(appointments.status, "CANCELLED"),
        ),
      )
      .orderBy(asc(appointments.scheduledStart), asc(appointments.createdAt)),
    db
      .select({
        professionalId: scheduleBlocks.professionalId,
        startDate: scheduleBlocks.startDate,
        endDate: scheduleBlocks.endDate,
        startTime: scheduleBlocks.startTime,
        endTime: scheduleBlocks.endTime,
        blockType: scheduleBlocks.blockType,
        reason: scheduleBlocks.reason,
      })
      .from(scheduleBlocks)
      .where(
        and(
          lte(scheduleBlocks.startDate, saturdayStr),
          gte(scheduleBlocks.endDate, mondayStr),
          or(
            isNull(scheduleBlocks.professionalId),
            inArray(scheduleBlocks.professionalId, profIds),
          ),
        ),
      )
      .orderBy(asc(scheduleBlocks.startDate), asc(scheduleBlocks.createdAt)),
  ]);

  // Index appointments by `${dateStr}:${professionalId}`
  const appointmentsByDayAndProf = new Map<string, InternalAppointmentRow[]>();
  for (const row of weekAppointments) {
    const apptDateStr = formatDateInClinicTimezone(row.scheduledStart);
    const key = `${apptDateStr}:${row.professionalId}`;
    const list = appointmentsByDayAndProf.get(key) ?? [];
    list.push(row);
    appointmentsByDayAndProf.set(key, list);
  }

  const days: WeekOccupancyDay[] = weekDates.map((dayInfo) => {
    const profSummaries: WeekOccupancyProfessionalSummary[] = activeProfessionals.map(
      (professional) => {
        const dayCalendarBlocks = weekCalendarBlockRows.filter(
          (block) =>
            block.startDate <= dayInfo.date &&
            block.endDate >= dayInfo.date &&
            (block.professionalId === null || block.professionalId === professional.id),
        );

        const grid = buildProfessionalDayGrid({
          dateStr: dayInfo.date,
          dayOfWeek: dayInfo.dayOfWeek,
          professional,
          defaultSpecialty: defaultSpecialtyByProf.get(professional.id) ?? null,
          allBlocksForProfessional: scheduleBlocksByProf.get(professional.id) ?? [],
          dayCalendarBlocks,
          dayAppointments:
            appointmentsByDayAndProf.get(`${dayInfo.date}:${professional.id}`) ?? [],
        });

        return {
          professionalId: grid.professionalId,
          professionalName: grid.professionalName,
          worksToday: grid.worksToday,
          blockedReason: grid.blockedReason,
          blockType: grid.blockType,
          totalSlots: grid.totalSlots,
          bookedSlots: grid.bookedSlots,
          freeSlots: grid.freeSlots,
        };
      },
    );

    return {
      date: dayInfo.date,
      dayOfWeek: dayInfo.dayOfWeek,
      label: dayInfo.label,
      professionals: profSummaries,
    };
  });

  return {
    weekStart: mondayStr,
    weekEnd: saturdayStr,
    timezone: CLINIC_TIMEZONE,
    days,
  };
}
