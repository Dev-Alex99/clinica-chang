/*
 * The agenda's data: the payloads of `GET /api/v1/appointments/slots` (day grid and week
 * occupancy), the views and their routes, and the pure helpers the screens share.
 */
import { z } from "zod";
import { APPOINTMENT_STATUSES, APPOINTMENT_TYPES, SCHEDULE_BLOCK_TYPES } from "@/db/schema/enums";
import type { AppointmentStatus, AppointmentType } from "@/db/schema/enums";
import { formatLongDatePtBr } from "@/lib/format/dates";
import type { DatePlacement } from "@/lib/format/dates";
import { getTodayBahiaIso } from "./types";

export type AgendaViewMode = "day" | "week" | "list";

/** Dia, Semana and Lista, each at its own URL (spec 05, ticket 04). */
export const AGENDA_VIEWS = [
  { href: "/recepcao/agenda", label: "Dia" },
  { href: "/recepcao/agenda/semana", label: "Semana" },
  { href: "/recepcao/agenda/lista", label: "Lista" },
] as const;

export function agendaViewFromPath(pathname: string | null): AgendaViewMode {
  if (pathname?.startsWith("/recepcao/agenda/semana") === true) return "week";
  if (pathname?.startsWith("/recepcao/agenda/lista") === true) return "list";
  return "day";
}

/**
 * The agenda's state in the URL (`?data=&profissional=`): the date unless it is today, and the
 * professional filter when there is one. Every view link carries it, so switching view keeps it.
 */
export function agendaQuery(
  date: string,
  todayIso: string,
  professionalId: string,
): Readonly<Record<string, string>> {
  return { data: date === todayIso ? "" : date, profissional: professionalId };
}

/** The day view of `date`, optionally filtered to one professional. */
export function dayViewHref(date: string, professionalId?: string): string {
  const params = new URLSearchParams({ data: date });
  if (professionalId !== undefined) params.set("profissional", professionalId);
  return `/recepcao/agenda?${params.toString()}`;
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** `?data=` when it is a date, else today. */
export function initialAgendaDate(raw: string | null | undefined): string {
  return raw !== null && raw !== undefined && ISO_DATE.test(raw) ? raw : getTodayBahiaIso();
}

const slotAppointmentSchema = z.object({
  id: z.string(),
  patientId: z.string(),
  patientDisplayName: z.string(),
  professionalId: z.string(),
  specialtyId: z.string(),
  specialtyName: z.string(),
  roomId: z.string().nullable(),
  roomName: z.string().nullable(),
  scheduledStart: z.string(),
  scheduledEnd: z.string(),
  startLabel: z.string(),
  endLabel: z.string(),
  appointmentType: z.enum(APPOINTMENT_TYPES),
  status: z.enum(APPOINTMENT_STATUSES),
  isWalkIn: z.boolean(),
  isEncaixe: z.boolean(),
  notes: z.string().nullable(),
  version: z.number(),
});

export type SlotAppointmentDto = z.infer<typeof slotAppointmentSchema>;

const daySlotItemSchema = z.object({
  startIso: z.string(),
  endIso: z.string(),
  startLabel: z.string(),
  endLabel: z.string(),
  roomId: z.string().nullable(),
  status: z.enum(["FREE", "OCCUPIED", "BLOCKED"]),
  blockedReason: z.string().nullable().optional(),
  blockType: z.enum(SCHEDULE_BLOCK_TYPES).nullable().optional(),
  appointments: z.array(slotAppointmentSchema),
});

export type DaySlotItemDto = z.infer<typeof daySlotItemSchema>;

const professionalDaySlotGridSchema = z.object({
  professionalId: z.string(),
  professionalName: z.string(),
  councilLabel: z.string(),
  defaultSpecialtyId: z.string().nullable(),
  defaultSpecialtyName: z.string().nullable(),
  defaultRoomId: z.string().nullable(),
  defaultRoomName: z.string().nullable(),
  worksToday: z.boolean(),
  blockedReason: z.string().nullable().optional(),
  blockType: z.enum(SCHEDULE_BLOCK_TYPES).nullable().optional(),
  hasConfiguredSchedule: z.boolean(),
  slotDurationMinutes: z.number(),
  totalSlots: z.number(),
  bookedSlots: z.number(),
  freeSlots: z.number(),
  slots: z.array(daySlotItemSchema),
  offGridAppointments: z.array(slotAppointmentSchema),
});

export type ProfessionalDayGridDto = z.infer<typeof professionalDaySlotGridSchema>;

export const daySlotsResponseSchema = z.object({
  data: z.object({
    date: z.string(),
    dayOfWeek: z.number(),
    timezone: z.string(),
    professionals: z.array(professionalDaySlotGridSchema),
  }),
});

export type DaySlotsGridDto = z.infer<typeof daySlotsResponseSchema>["data"];

const weekOccupancyProfessionalSchema = z.object({
  professionalId: z.string(),
  professionalName: z.string(),
  worksToday: z.boolean(),
  blockedReason: z.string().nullable().optional(),
  blockType: z.enum(SCHEDULE_BLOCK_TYPES).nullable().optional(),
  totalSlots: z.number(),
  bookedSlots: z.number(),
  freeSlots: z.number(),
});

export type WeekOccupancyProfessionalDto = z.infer<typeof weekOccupancyProfessionalSchema>;

export const weekOccupancyResponseSchema = z.object({
  data: z.object({
    weekStart: z.string(),
    weekEnd: z.string(),
    timezone: z.string(),
    days: z.array(
      z.object({
        date: z.string(),
        dayOfWeek: z.number(),
        label: z.string(),
        professionals: z.array(weekOccupancyProfessionalSchema),
      }),
    ),
  }),
});

export type WeekOccupancyDto = z.infer<typeof weekOccupancyResponseSchema>["data"];

/** One appointment as the agenda shows it, from the day grid or from the list. */
export interface AgendaAppointment {
  readonly id: string;
  readonly patientId: string;
  readonly patientDisplayName: string;
  readonly professionalId: string;
  readonly professionalName: string;
  readonly specialtyName: string;
  readonly roomId: string | null;
  readonly roomName: string | null;
  readonly scheduledStart: string;
  readonly scheduledEnd: string;
  readonly startLabel: string;
  readonly endLabel: string;
  readonly appointmentType: AppointmentType;
  readonly status: AppointmentStatus;
  readonly isEncaixe: boolean;
  readonly notes: string | null;
  readonly cancellationReason: string | null;
  readonly version: number;
}

export function fromSlotAppointment(
  appointment: SlotAppointmentDto,
  professionalName: string,
): AgendaAppointment {
  return {
    ...appointment,
    professionalName,
    isEncaixe: appointment.isEncaixe || appointment.isWalkIn,
    cancellationReason: null,
  };
}

/** A free time the booking dialog can offer. */
export interface FreeTime {
  readonly start: string;
  readonly end: string;
}

/** What the booking dialog opens with: a group of free times, or an encaixe. */
export interface BookingRequest {
  readonly date: string;
  readonly isWalkIn: boolean;
  readonly professionalId?: string | undefined;
  readonly specialtyId?: string | null | undefined;
  readonly roomId?: string | null | undefined;
  /** The free times of a group in the day grid; the first one is proposed. */
  readonly freeTimes?: readonly FreeTime[] | undefined;
}

/** A row of a professional's day: consecutive free or blocked slots collapse into one. */
export type DayRow =
  | {
      readonly kind: "free";
      readonly key: string;
      readonly start: string;
      readonly end: string;
      readonly roomId: string | null;
      readonly times: readonly FreeTime[];
    }
  | {
      readonly kind: "blocked";
      readonly key: string;
      readonly start: string;
      readonly end: string;
      readonly reason: string;
    }
  | { readonly kind: "occupied"; readonly key: string; readonly slot: DaySlotItemDto };

function blockedReasonOf(slot: DaySlotItemDto): string {
  const reason = slot.blockedReason;
  return reason !== undefined && reason !== null && reason.length > 0
    ? reason
    : "Horário indisponível";
}

export function groupDayRows(slots: readonly DaySlotItemDto[]): DayRow[] {
  const rows: DayRow[] = [];
  for (const slot of slots) {
    const last = rows.at(-1);
    if (slot.status === "FREE") {
      const time = { start: slot.startLabel, end: slot.endLabel };
      if (last?.kind === "free" && last.end === slot.startLabel) {
        rows[rows.length - 1] = { ...last, end: slot.endLabel, times: [...last.times, time] };
      } else {
        rows.push({
          kind: "free",
          key: slot.startIso,
          start: slot.startLabel,
          end: slot.endLabel,
          roomId: slot.roomId,
          times: [time],
        });
      }
      continue;
    }
    if (slot.status === "BLOCKED") {
      const reason = blockedReasonOf(slot);
      if (last?.kind === "blocked" && last.reason === reason && last.end === slot.startLabel) {
        rows[rows.length - 1] = { ...last, end: slot.endLabel };
      } else {
        rows.push({
          kind: "blocked",
          key: slot.startIso,
          start: slot.startLabel,
          end: slot.endLabel,
          reason,
        });
      }
      continue;
    }
    rows.push({ kind: "occupied", key: slot.startIso, slot });
  }
  return rows;
}

export function freeSlotsLabel(count: number): string {
  return count === 1 ? "1 horário livre" : `${count} horários livres`;
}

export function addDaysIso(isoDate: string, deltaDays: number): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  if (year === undefined || month === undefined || day === undefined) {
    return getTodayBahiaIso();
  }
  if (Number.isNaN(year) || Number.isNaN(month) || Number.isNaN(day)) {
    return getTodayBahiaIso();
  }
  return new Date(Date.UTC(year, month - 1, day + deltaDays)).toISOString().slice(0, 10);
}

export function addMinutesToTime(timeHhMm: string, minutesToAdd: number): string {
  const [hours, minutes] = timeHhMm.split(":").map(Number);
  if (hours === undefined || minutes === undefined || Number.isNaN(hours + minutes)) {
    return "09:30";
  }
  const total = Math.min(23 * 60 + 55, hours * 60 + minutes + minutesToAdd);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/** "sábado, 12 de dezembro" for an ISO date of the clinic's calendar. */
export function formatAgendaDate(isoDate: string, placement: DatePlacement = "inline"): string {
  return formatLongDatePtBr(new Date(`${isoDate}T12:00:00-03:00`), placement);
}
