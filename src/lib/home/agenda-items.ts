import { z } from "zod";
import { APPOINTMENT_STATUSES, APPOINTMENT_TYPES } from "@/db/schema/enums";

/**
 * The professional's own appointments on the home page (spec 03, D6), read-only: status, visit
 * type, the reception note and whether reception recorded a triage. This module has no server
 * dependencies so client components can import it.
 */
export const AGENDA_RANGES = ["TODAY", "WEEK"] as const;
export type AgendaRange = (typeof AGENDA_RANGES)[number];

export const agendaRangeSchema = z.enum(AGENDA_RANGES, {
  errorMap: () => ({ message: "Período da agenda inválido." }),
});

export const agendaItemSchema = z
  .object({
    appointmentId: z.string().uuid(),
    patientId: z.string().uuid(),
    patientDisplayName: z.string().min(1),
    scheduledStart: z.string().datetime(),
    scheduledEnd: z.string().datetime(),
    status: z.enum(APPOINTMENT_STATUSES),
    appointmentType: z.enum(APPOINTMENT_TYPES),
    /** Already cut to the queue's 140 characters by the server. */
    receptionNote: z.string().nullable(),
    specialtyName: z.string().min(1),
    hasTriage: z.boolean(),
  })
  .strict();

export type AgendaItem = z.infer<typeof agendaItemSchema>;

export const professionalAgendaSchema = z
  .object({
    range: agendaRangeSchema,
    /** First and last clinic day (`YYYY-MM-DD`, America/Bahia) of the range. */
    fromDate: z.string(),
    toDate: z.string(),
    items: z.array(agendaItemSchema),
  })
  .strict();

export type ProfessionalAgenda = z.infer<typeof professionalAgendaSchema>;
