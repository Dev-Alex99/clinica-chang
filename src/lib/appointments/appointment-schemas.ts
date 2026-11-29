import { z } from "zod";
import { APPOINTMENT_STATUSES, APPOINTMENT_TYPES } from "@/db/schema/enums";

export const CLINIC_TIMEZONE = "America/Bahia" as const;
const BAHIA_UTC_OFFSET = "-03:00" as const;

const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const uuidSchema = z.string().uuid("Identificador UUID inválido.");

const isoDateTimeSchema = z
  .union([
    z
      .string()
      .datetime({
        offset: true,
        message: "Data e hora devem estar no formato ISO-8601 com fuso horário.",
      }),
    z.date(),
  ])
  .transform((value) => (value instanceof Date ? value : new Date(value)))
  .refine((date) => !Number.isNaN(date.getTime()), {
    message: "Data e hora inválidas.",
  });

const dateOrIsoDateTimeSchema = z
  .union([
    z.string().regex(DATE_ONLY_REGEX, "Data deve estar no formato AAAA-MM-DD."),
    z.string().datetime({
      offset: true,
      message: "Data e hora devem estar no formato ISO-8601 com fuso horário.",
    }),
    z.date(),
  ]);

export const appointmentTypeSchema = z.enum(APPOINTMENT_TYPES);
export const appointmentStatusSchema = z.enum(APPOINTMENT_STATUSES);

export const UPDATABLE_APPOINTMENT_STATUSES = [
  "SCHEDULED",
  "CONFIRMED",
  "CANCELLED",
  "NO_SHOW",
] as const;

export const updatableAppointmentStatusSchema = z.enum(UPDATABLE_APPOINTMENT_STATUSES);

export const appointmentIdParamSchema = z
  .object({
    id: uuidSchema,
  })
  .strict();

export const createAppointmentSchema = z
  .object({
    patientId: uuidSchema,
    professionalId: uuidSchema,
    specialtyId: uuidSchema,
    roomId: uuidSchema.nullable().optional(),
    scheduledStart: isoDateTimeSchema,
    scheduledEnd: isoDateTimeSchema,
    appointmentType: appointmentTypeSchema.optional(),
    isWalkIn: z.boolean().optional(),
    allowOverlap: z.boolean().optional(),
    referralId: uuidSchema.optional(),
    notes: z
      .string()
      .trim()
      .max(1000, "Observações administrativas não podem exceder 1000 caracteres.")
      .nullable()
      .optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.scheduledEnd.getTime() <= data.scheduledStart.getTime()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["scheduledEnd"],
        message: "O horário de término deve ser posterior ao horário de início.",
      });
    }
  });

export type CreateAppointmentInput = z.input<typeof createAppointmentSchema>;
export type ParsedCreateAppointmentInput = z.output<typeof createAppointmentSchema>;

export const updateAppointmentSchema = z
  .object({
    professionalId: uuidSchema.optional(),
    specialtyId: uuidSchema.optional(),
    roomId: uuidSchema.nullable().optional(),
    scheduledStart: isoDateTimeSchema.optional(),
    scheduledEnd: isoDateTimeSchema.optional(),
    appointmentType: appointmentTypeSchema.optional(),
    isWalkIn: z.boolean().optional(),
    allowOverlap: z.boolean().optional(),
    status: updatableAppointmentStatusSchema.optional(),
    notes: z
      .string()
      .trim()
      .max(1000, "Observações administrativas não podem exceder 1000 caracteres.")
      .nullable()
      .optional(),
    cancellationReason: z
      .string()
      .trim()
      .max(500, "O motivo do cancelamento não pode exceder 500 caracteres.")
      .nullable()
      .optional(),
    version: z.number().int().positive("Versão inválida.").optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    const hasMutatingField =
      data.professionalId !== undefined ||
      data.specialtyId !== undefined ||
      data.roomId !== undefined ||
      data.scheduledStart !== undefined ||
      data.scheduledEnd !== undefined ||
      data.appointmentType !== undefined ||
      data.isWalkIn !== undefined ||
      data.status !== undefined ||
      data.notes !== undefined ||
      data.cancellationReason !== undefined;

    if (!hasMutatingField) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Informe ao menos um campo para atualizar o agendamento.",
      });
    }

    if (
      data.scheduledStart !== undefined &&
      data.scheduledEnd !== undefined &&
      data.scheduledEnd.getTime() <= data.scheduledStart.getTime()
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["scheduledEnd"],
        message: "O horário de término deve ser posterior ao horário de início.",
      });
    }
  });

export type UpdateAppointmentInput = z.input<typeof updateAppointmentSchema>;
export type ParsedUpdateAppointmentInput = z.output<typeof updateAppointmentSchema>;

export const listAppointmentsQuerySchema = z
  .object({
    date: z
      .string()
      .regex(DATE_ONLY_REGEX, "Data deve estar no formato AAAA-MM-DD.")
      .optional(),
    startDate: dateOrIsoDateTimeSchema.optional(),
    endDate: dateOrIsoDateTimeSchema.optional(),
    professionalId: uuidSchema.optional(),
    specialtyId: uuidSchema.optional(),
    status: appointmentStatusSchema.optional(),
  })
  .strict();

export type ListAppointmentsQueryInput = z.input<typeof listAppointmentsQuerySchema>;
export type ParsedListAppointmentsQuery = z.output<typeof listAppointmentsQuerySchema>;

/**
 * Formats a `Date` as `YYYY-MM-DD` in the clinic's canonical timezone (`America/Bahia`, UTC-3).
 */
export function formatDateInClinicTimezone(date: Date): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: CLINIC_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/**
 * Converts a date-only string (`YYYY-MM-DD`), ISO-8601 string, or `Date` into a UTC `Date`
 * bound in `America/Bahia` (UTC-3).
 */
export function parseClinicRangeBoundary(
  value: string | Date,
  boundary: "start" | "end",
): Date {
  if (value instanceof Date) {
    return value;
  }

  if (DATE_ONLY_REGEX.test(value)) {
    const timeSuffix = boundary === "start" ? "T00:00:00.000" : "T23:59:59.999";
    return new Date(`${value}${timeSuffix}${BAHIA_UTC_OFFSET}`);
  }

  return new Date(value);
}

/**
 * Resolves the effective `[rangeStart, rangeEnd]` UTC interval for appointment listing.
 * Defaults to the full current day in `America/Bahia` (UTC-3).
 */
export function resolveAppointmentDateRange(
  query: ParsedListAppointmentsQuery,
  now: Date = new Date(),
): { readonly rangeStart: Date; readonly rangeEnd: Date } {
  if (query.startDate !== undefined || query.endDate !== undefined) {
    const todayStr = formatDateInClinicTimezone(now);
    const rangeStart = parseClinicRangeBoundary(
      query.startDate ?? query.date ?? todayStr,
      "start",
    );
    const rangeEnd = parseClinicRangeBoundary(
      query.endDate ?? query.startDate ?? query.date ?? todayStr,
      "end",
    );
    return { rangeStart, rangeEnd };
  }

  const targetDay = query.date ?? formatDateInClinicTimezone(now);
  return {
    rangeStart: parseClinicRangeBoundary(targetDay, "start"),
    rangeEnd: parseClinicRangeBoundary(targetDay, "end"),
  };
}
