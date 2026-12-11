import { z } from "zod";
import { APPOINTMENT_TYPES } from "@/db/schema/enums";
import { queueTriageSchema } from "@/components/shared/triage/triage-api";

/** The doctor's queue as `GET /api/v1/encounters` and the queue SSE stream serialize it. */
export const encounterPrioritySchema = z.enum(["NORMAL", "PRIORITY_LEGAL", "URGENT"]);
export type EncounterPriority = z.infer<typeof encounterPrioritySchema>;

export const encounterStatusSchema = z.enum([
  "WAITING",
  "CALLED",
  "IN_PROGRESS",
  "FINISHED",
  "CANCELLED",
  "NO_SHOW",
]);
export type EncounterStatus = z.infer<typeof encounterStatusSchema>;

export const encounterQueueItemSchema = z.object({
  id: z.string().uuid(),
  appointmentId: z.string().uuid().nullable(),
  patientId: z.string().uuid(),
  patientDisplayName: z.string().min(1),
  patientAgeLabel: z.string().min(1),
  appointmentType: z.enum(APPOINTMENT_TYPES),
  receptionNote: z.string().nullable(),
  triage: queueTriageSchema,
  professionalId: z.string().uuid(),
  professionalName: z.string().min(1),
  specialtyId: z.string().uuid(),
  specialtyCode: z.string().min(1),
  specialtyName: z.string().min(1),
  roomId: z.string().uuid(),
  roomCode: z.string().min(1),
  roomName: z.string().min(1),
  queueNumber: z.string().min(1),
  priorityLevel: encounterPrioritySchema,
  status: encounterStatusSchema,
  checkedInAt: z.string().datetime(),
  calledAt: z.string().datetime().nullable(),
  startedAt: z.string().datetime().nullable(),
  finishedAt: z.string().datetime().nullable(),
  checkedInBy: z.string().uuid(),
  version: z.number().int().positive(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export type EncounterQueueItemDto = z.infer<typeof encounterQueueItemSchema>;

export const encountersListResponseSchema = z.object({
  data: z.array(encounterQueueItemSchema),
});

export const singleEncounterResponseSchema = z.object({
  data: encounterQueueItemSchema,
});

export const apiErrorResponseSchema = z.object({
  code: z.string().optional(),
  detail: z.string().optional(),
  status: z.number().optional(),
});

export const sseEventPayloadSchema = z.object({
  type: z.enum([
    "ENCOUNTER_CREATED",
    "ENCOUNTER_UPDATED",
    "ENCOUNTER_REASSIGNED",
    "TRIAGE_RECORDED",
  ]),
  encounterId: z.string().uuid(),
  professionalId: z.string().uuid(),
  previousProfessionalId: z.string().uuid().optional(),
  roomId: z.string().uuid(),
  status: encounterStatusSchema,
  version: z.number().int().positive(),
  timestamp: z.string().datetime(),
});
