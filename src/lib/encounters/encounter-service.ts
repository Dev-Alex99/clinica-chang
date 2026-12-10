import { and, count, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import type { AppDatabase } from "@/db";
import {
  appointments,
  encounters,
  patients,
  professionals,
  rooms,
  specialties,
  users,
} from "@/db/schema";
import { ENCOUNTER_PRIORITIES, ENCOUNTER_STATUSES } from "@/db/schema/enums";
import type { EncounterPriority, EncounterStatus } from "@/db/schema/enums";
import { generateUuidV7 } from "@/db/uuid";
import { syncAppointmentWithClosedEncounter } from "@/lib/appointments/appointment-encounter-sync";
import { formatDateInClinicTimezone } from "@/lib/appointments/appointment-schemas";
import { InvalidAppointmentTransitionError } from "@/lib/appointments/appointment-transitions";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import type { DbOrTx } from "@/lib/audit/audit-service";
import { assertAuthorized, AuthorizationError } from "@/lib/auth/rbac";
import { hasAnyRole } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { logger } from "@/lib/logger";
import {
  assertValidEncounterTransition,
  canReassignEncounter,
  InvalidTransitionError,
  sortEncounterQueue,
} from "./encounter-state-machine";
import { AppointmentNotTodayError, assertAppointmentIsToday } from "./check-in-date-guard";
import { emitQueueNotification } from "./sse-hub";

export { InvalidTransitionError } from "./encounter-state-machine";

const BAHIA_UTC_OFFSET = "-03:00";
const ISO_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

const uuidSchema = z.string().uuid();

export const listEncountersFilterSchema = z.object({
  date: z
    .string()
    .regex(ISO_DATE_REGEX, "Data deve estar no formato AAAA-MM-DD.")
    .optional(),
  status: z.enum(ENCOUNTER_STATUSES).optional(),
  professionalId: z.string().uuid().optional(),
  mineOnly: z.boolean().optional(),
});

export type ListEncountersFilters = z.infer<typeof listEncountersFilterSchema>;

export const checkInEncounterInputSchema = z
  .object({
    appointmentId: z.string().uuid().nullable().optional(),
    patientId: z.string().uuid().optional(),
    professionalId: z.string().uuid().optional(),
    specialtyId: z.string().uuid().optional(),
    roomId: z.string().uuid().optional(),
    priorityLevel: z.enum(ENCOUNTER_PRIORITIES).default("NORMAL"),
    queueNumber: z.string().trim().min(1).max(16).optional(),
  })
  .superRefine((data, ctx) => {
    const hasAppointment =
      data.appointmentId !== undefined && data.appointmentId !== null;
    if (!hasAppointment) {
      if (data.patientId === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["patientId"],
          message: "Paciente é obrigatório para encaixe sem agendamento.",
        });
      }
      if (data.professionalId === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["professionalId"],
          message: "Profissional é obrigatório para encaixe sem agendamento.",
        });
      }
      if (data.specialtyId === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["specialtyId"],
          message: "Especialidade é obrigatória para encaixe sem agendamento.",
        });
      }
      if (data.roomId === undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["roomId"],
          message: "Consultório é obrigatório para encaixe sem agendamento.",
        });
      }
    }
  });

export type CheckInEncounterInput = z.input<typeof checkInEncounterInputSchema>;

export const transitionEncounterInputSchema = z.object({
  targetStatus: z.enum(ENCOUNTER_STATUSES),
  version: z.number().int().positive(),
  reason: z.string().trim().min(1).max(500).optional(),
});

export type TransitionEncounterInput = z.infer<typeof transitionEncounterInputSchema>;

export const reassignEncounterInputSchema = z
  .object({
    version: z.number().int().positive(),
    professionalId: z.string().uuid().optional(),
    roomId: z.string().uuid().optional(),
    priorityLevel: z.enum(ENCOUNTER_PRIORITIES).optional(),
    reason: z.string().trim().min(1).max(500).optional(),
  })
  .refine(
    (data) =>
      data.professionalId !== undefined ||
      data.roomId !== undefined ||
      data.priorityLevel !== undefined,
    {
      message:
        "Informe ao menos um campo para reencaminhamento (profissional, consultório ou prioridade).",
    },
  );

export type ReassignEncounterInput = z.infer<typeof reassignEncounterInputSchema>;

export interface EncounterQueueItem {
  readonly id: string;
  readonly appointmentId: string | null;
  readonly patientId: string;
  readonly patientDisplayName: string;
  readonly professionalId: string;
  readonly professionalName: string;
  readonly specialtyId: string;
  readonly specialtyCode: string;
  readonly specialtyName: string;
  readonly roomId: string;
  readonly roomCode: string;
  readonly roomName: string;
  readonly queueNumber: string;
  readonly priorityLevel: EncounterPriority;
  readonly status: EncounterStatus;
  readonly checkedInAt: Date;
  readonly calledAt: Date | null;
  readonly startedAt: Date | null;
  readonly finishedAt: Date | null;
  readonly checkedInBy: string;
  readonly version: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export class EncounterNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "ENCOUNTER_NOT_FOUND" as const;
  public readonly encounterId: string;
  public readonly userMessagePtBr: string;

  constructor(encounterId: string, userMessagePtBr?: string) {
    super(`Encounter ${encounterId} not found`);
    this.name = "EncounterNotFoundError";
    this.encounterId = encounterId;
    this.userMessagePtBr = userMessagePtBr ?? "Atendimento não encontrado.";
  }
}

export class OptimisticLockError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "OPTIMISTIC_LOCK_CONFLICT" as const;
  public readonly encounterId: string;
  public readonly expectedVersion: number;
  public readonly userMessagePtBr =
    "Este atendimento foi atualizado por outro usuário. Recarregue a fila." as const;

  constructor(encounterId: string, expectedVersion: number) {
    super(
      `Optimistic lock conflict on encounter ${encounterId} (expected version ${expectedVersion})`,
    );
    this.name = "OptimisticLockError";
    this.encounterId = encounterId;
    this.expectedVersion = expectedVersion;
  }
}

export class EncounterConflictError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "ENCOUNTER_CONFLICT" as const;
  public readonly userMessagePtBr: string;

  constructor(message: string, userMessagePtBr: string) {
    super(message);
    this.name = "EncounterConflictError";
    this.userMessagePtBr = userMessagePtBr;
  }
}

export class EncounterValidationError extends Error {
  public readonly statusCode = 400 as const;
  public readonly code = "VALIDATION_ERROR" as const;
  public readonly userMessagePtBr: string;

  constructor(message: string, userMessagePtBr: string) {
    super(message);
    this.name = "EncounterValidationError";
    this.userMessagePtBr = userMessagePtBr;
  }
}

function resolveActorRole(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

function getBahiaDayBounds(dateStr: string): { readonly start: Date; readonly nextDayStart: Date } {
  const start = new Date(`${dateStr}T00:00:00.000${BAHIA_UTC_OFFSET}`);
  if (Number.isNaN(start.getTime())) {
    throw new EncounterValidationError(
      `Invalid calendar date: ${dateStr}`,
      "Data informada é inválida.",
    );
  }
  const nextDayStart = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  return { start, nextDayStart };
}

function priorityQueuePrefix(priority: EncounterPriority): string {
  switch (priority) {
    case "URGENT":
      return "U";
    case "PRIORITY_LEGAL":
      return "P";
    case "NORMAL":
      return "N";
  }
}

async function generateQueueNumber(
  tx: DbOrTx,
  priorityLevel: EncounterPriority,
  now: Date,
): Promise<string> {
  const todayStr = formatDateInClinicTimezone(now);
  const { start, nextDayStart } = getBahiaDayBounds(todayStr);

  // Serialize numbering per clinic day so concurrent check-ins cannot share a ticket.
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${`queue:${todayStr}`}, 0))`);

  const [row] = await tx
    .select({ total: count() })
    .from(encounters)
    .where(and(gte(encounters.checkedInAt, start), lt(encounters.checkedInAt, nextDayStart)));

  const nextSeq = (row?.total ?? 0) + 1;
  const prefix = priorityQueuePrefix(priorityLevel);
  return `${prefix}${String(nextSeq).padStart(3, "0")}`;
}

async function assertNotAlreadyQueued(
  tx: DbOrTx,
  patientId: string,
  professionalId: string,
  now: Date,
): Promise<void> {
  const { start, nextDayStart } = getBahiaDayBounds(formatDateInClinicTimezone(now));
  const [open] = await tx
    .select({ id: encounters.id })
    .from(encounters)
    .where(
      and(
        eq(encounters.patientId, patientId),
        eq(encounters.professionalId, professionalId),
        inArray(encounters.status, ["WAITING", "CALLED", "IN_PROGRESS"]),
        gte(encounters.checkedInAt, start),
        lt(encounters.checkedInAt, nextDayStart),
      ),
    )
    .limit(1);

  if (open !== undefined) {
    throw new EncounterConflictError(
      `Patient ${patientId} already has open encounter ${open.id}`,
      "Este paciente já está na fila deste profissional hoje.",
    );
  }
}

async function loadHydratedEncounter(
  dbOrTx: DbOrTx,
  encounterId: string,
): Promise<EncounterQueueItem> {
  const [row] = await dbOrTx
    .select({
      id: encounters.id,
      appointmentId: encounters.appointmentId,
      patientId: encounters.patientId,
      patientFullName: patients.fullName,
      patientSocialName: patients.socialName,
      professionalId: encounters.professionalId,
      professionalName: users.fullName,
      specialtyId: encounters.specialtyId,
      specialtyCode: specialties.code,
      specialtyName: specialties.namePt,
      roomId: encounters.roomId,
      roomCode: rooms.code,
      roomName: rooms.namePt,
      queueNumber: encounters.queueNumber,
      priorityLevel: encounters.priorityLevel,
      status: encounters.status,
      checkedInAt: encounters.checkedInAt,
      calledAt: encounters.calledAt,
      startedAt: encounters.startedAt,
      finishedAt: encounters.finishedAt,
      checkedInBy: encounters.checkedInBy,
      version: encounters.version,
      createdAt: encounters.createdAt,
      updatedAt: encounters.updatedAt,
    })
    .from(encounters)
    .innerJoin(patients, eq(encounters.patientId, patients.id))
    .innerJoin(professionals, eq(encounters.professionalId, professionals.id))
    .innerJoin(users, eq(professionals.userId, users.id))
    .innerJoin(specialties, eq(encounters.specialtyId, specialties.id))
    .innerJoin(rooms, eq(encounters.roomId, rooms.id))
    .where(eq(encounters.id, encounterId))
    .limit(1);

  if (row === undefined) {
    throw new EncounterNotFoundError(encounterId);
  }

  return {
    id: row.id,
    appointmentId: row.appointmentId,
    patientId: row.patientId,
    patientDisplayName:
      row.patientSocialName !== null && row.patientSocialName.trim().length > 0
        ? row.patientSocialName
        : row.patientFullName,
    professionalId: row.professionalId,
    professionalName: row.professionalName,
    specialtyId: row.specialtyId,
    specialtyCode: row.specialtyCode,
    specialtyName: row.specialtyName,
    roomId: row.roomId,
    roomCode: row.roomCode,
    roomName: row.roomName,
    queueNumber: row.queueNumber,
    priorityLevel: row.priorityLevel,
    status: row.status,
    checkedInAt: row.checkedInAt,
    calledAt: row.calledAt,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    checkedInBy: row.checkedInBy,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

/**
 * Lists the clinic's encounter queue for a calendar day in `America/Bahia`,
 * ordered by Brazilian legal priority (`URGENT` > `PRIORITY_LEGAL` > `NORMAL`)
 * and FIFO `checkedInAt`.
 */
export async function listEncounters(
  actor: AuthActor,
  rawFilters: ListEncountersFilters = {},
  db: AppDatabase = getDb(),
): Promise<EncounterQueueItem[]> {
  assertAuthorized(actor, "encounters", "read");

  const filters = listEncountersFilterSchema.parse(rawFilters);
  const canViewAllClinic = hasAnyRole(actor, ["SECRETARY", "ADMIN"]);

  let effectiveProfessionalId: string | undefined = filters.professionalId;

  if (!canViewAllClinic) {
    if (filters.professionalId !== undefined) {
      assertAuthorized(actor, "encounters", "read", {
        recordOwnerProfessionalId: filters.professionalId,
      });
    }
    if (actor.professionalId === null || actor.professionalId.trim().length === 0) {
      return [];
    }
    effectiveProfessionalId = actor.professionalId;
  } else if (filters.mineOnly === true) {
    if (actor.professionalId === null || actor.professionalId.trim().length === 0) {
      return [];
    }
    effectiveProfessionalId = actor.professionalId;
  }

  const targetDate = filters.date ?? formatDateInClinicTimezone(new Date());
  const { start, nextDayStart } = getBahiaDayBounds(targetDate);

  const conditions = [
    gte(encounters.checkedInAt, start),
    lt(encounters.checkedInAt, nextDayStart),
  ];

  if (effectiveProfessionalId !== undefined) {
    conditions.push(eq(encounters.professionalId, effectiveProfessionalId));
  }
  if (filters.status !== undefined) {
    conditions.push(eq(encounters.status, filters.status));
  }

  const rows = await db
    .select({
      id: encounters.id,
      appointmentId: encounters.appointmentId,
      patientId: encounters.patientId,
      patientFullName: patients.fullName,
      patientSocialName: patients.socialName,
      professionalId: encounters.professionalId,
      professionalName: users.fullName,
      specialtyId: encounters.specialtyId,
      specialtyCode: specialties.code,
      specialtyName: specialties.namePt,
      roomId: encounters.roomId,
      roomCode: rooms.code,
      roomName: rooms.namePt,
      queueNumber: encounters.queueNumber,
      priorityLevel: encounters.priorityLevel,
      status: encounters.status,
      checkedInAt: encounters.checkedInAt,
      calledAt: encounters.calledAt,
      startedAt: encounters.startedAt,
      finishedAt: encounters.finishedAt,
      checkedInBy: encounters.checkedInBy,
      version: encounters.version,
      createdAt: encounters.createdAt,
      updatedAt: encounters.updatedAt,
    })
    .from(encounters)
    .innerJoin(patients, eq(encounters.patientId, patients.id))
    .innerJoin(professionals, eq(encounters.professionalId, professionals.id))
    .innerJoin(users, eq(professionals.userId, users.id))
    .innerJoin(specialties, eq(encounters.specialtyId, specialties.id))
    .innerJoin(rooms, eq(encounters.roomId, rooms.id))
    .where(and(...conditions));

  const hydrated: EncounterQueueItem[] = rows.map((row) => ({
    id: row.id,
    appointmentId: row.appointmentId,
    patientId: row.patientId,
    patientDisplayName:
      row.patientSocialName !== null && row.patientSocialName.trim().length > 0
        ? row.patientSocialName
        : row.patientFullName,
    professionalId: row.professionalId,
    professionalName: row.professionalName,
    specialtyId: row.specialtyId,
    specialtyCode: row.specialtyCode,
    specialtyName: row.specialtyName,
    roomId: row.roomId,
    roomCode: row.roomCode,
    roomName: row.roomName,
    queueNumber: row.queueNumber,
    priorityLevel: row.priorityLevel,
    status: row.status,
    checkedInAt: row.checkedInAt,
    calledAt: row.calledAt,
    startedAt: row.startedAt,
    finishedAt: row.finishedAt,
    checkedInBy: row.checkedInBy,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }));

  return sortEncounterQueue(hydrated);
}

/**
 * Checks a patient into the waiting queue from an existing appointment
 * (marking the appointment `CHECKED_IN`) or as a walk-in (`Encaixe`).
 * Writes an atomic fail-closed audit log and emits `ENCOUNTER_CREATED` via `pg_notify`.
 */
export async function checkInEncounter(
  actor: AuthActor,
  rawInput: CheckInEncounterInput,
  clientMeta: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<EncounterQueueItem> {
  assertAuthorized(actor, "encounters", "create");

  const input = checkInEncounterInputSchema.parse(rawInput);
  const now = new Date();

  return db.transaction(async (tx) => {
    let patientId: string;
    let professionalId: string;
    let specialtyId: string;
    let roomId: string;
    let appointmentId: string | null = null;

    if (input.appointmentId !== undefined && input.appointmentId !== null) {
      const [appointment] = await tx
        .select()
        .from(appointments)
        .where(eq(appointments.id, input.appointmentId))
        .limit(1);

      if (appointment === undefined) {
        throw new EncounterValidationError(
          `Appointment ${input.appointmentId} not found`,
          "Agendamento não encontrado.",
        );
      }

      if (appointment.status === "CHECKED_IN") {
        throw new EncounterConflictError(
          `Appointment ${appointment.id} is already checked in`,
          "Este agendamento já realizou check-in.",
        );
      }

      if (
        appointment.status === "CANCELLED" ||
        appointment.status === "NO_SHOW" ||
        appointment.status === "COMPLETED"
      ) {
        throw new EncounterConflictError(
          `Appointment ${appointment.id} has non-checkable status ${appointment.status}`,
          "Não é possível realizar check-in para um agendamento cancelado, faltoso ou concluído.",
        );
      }

      assertAppointmentIsToday(appointment, now);

      const [existingForAppointment] = await tx
        .select({ id: encounters.id })
        .from(encounters)
        .where(eq(encounters.appointmentId, appointment.id))
        .limit(1);

      if (existingForAppointment !== undefined) {
        throw new EncounterConflictError(
          `Encounter already exists for appointment ${appointment.id}`,
          "Este agendamento já possui um atendimento na fila.",
        );
      }

      let resolvedRoomId = input.roomId ?? appointment.roomId;
      if (resolvedRoomId === null || resolvedRoomId === undefined) {
        const [prof] = await tx
          .select({ defaultRoomId: professionals.defaultRoomId })
          .from(professionals)
          .where(eq(professionals.id, appointment.professionalId))
          .limit(1);
        resolvedRoomId = prof?.defaultRoomId ?? null;
      }

      if (resolvedRoomId === null) {
        throw new EncounterValidationError(
          `Room is required for appointment ${appointment.id} check-in`,
          "Consultório é obrigatório para realizar o check-in.",
        );
      }

      appointmentId = appointment.id;
      patientId = appointment.patientId;
      professionalId = appointment.professionalId;
      specialtyId = appointment.specialtyId;
      roomId = resolvedRoomId;

      const updatedAppointments = await tx
        .update(appointments)
        .set({
          status: "CHECKED_IN",
          roomId,
          version: sql`${appointments.version} + 1`,
          updatedAt: now,
        })
        .where(
          and(
            eq(appointments.id, appointment.id),
            eq(appointments.version, appointment.version),
          ),
        )
        .returning({ id: appointments.id });

      if (updatedAppointments.length === 0) {
        throw new EncounterConflictError(
          `Concurrent update on appointment ${appointment.id} during check-in`,
          "Este agendamento foi atualizado por outro usuário. Recarregue a agenda.",
        );
      }
    } else {
      if (
        input.patientId === undefined ||
        input.professionalId === undefined ||
        input.specialtyId === undefined ||
        input.roomId === undefined
      ) {
        throw new EncounterValidationError(
          "Walk-in check-in requires patientId, professionalId, specialtyId, and roomId",
          "Paciente, profissional, especialidade e consultório são obrigatórios para o check-in.",
        );
      }
      patientId = input.patientId;
      professionalId = input.professionalId;
      specialtyId = input.specialtyId;
      roomId = input.roomId;
    }

    const queueNumber =
      input.queueNumber ?? (await generateQueueNumber(tx, input.priorityLevel, now));
    if (appointmentId === null) {
      // Checked after the daily queue lock, so a double click cannot enqueue the patient twice.
      await assertNotAlreadyQueued(tx, patientId, professionalId, now);
    }
    const encounterId = generateUuidV7();

    const [created] = await tx
      .insert(encounters)
      .values({
        id: encounterId,
        appointmentId,
        patientId,
        professionalId,
        specialtyId,
        roomId,
        queueNumber,
        priorityLevel: input.priorityLevel,
        status: "WAITING",
        checkedInAt: now,
        checkedInBy: actor.userId,
        version: 1,
        createdAt: now,
        updatedAt: now,
      })
      .returning();

    if (created === undefined) {
      throw new Error("Encounter insert returned no row");
    }

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "ENCOUNTER_CHECK_IN",
      resourceType: "encounter",
      resourceId: created.id,
      patientId: created.patientId,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: {
        appointmentId: created.appointmentId,
        professionalId: created.professionalId,
        specialtyId: created.specialtyId,
        roomId: created.roomId,
        priorityLevel: created.priorityLevel,
        status: created.status,
        version: created.version,
      },
    });

    await emitQueueNotification(tx, {
      type: "ENCOUNTER_CREATED",
      encounterId: created.id,
      professionalId: created.professionalId,
      roomId: created.roomId,
      status: created.status,
      version: created.version,
      timestamp: now.toISOString(),
    });

    return loadHydratedEncounter(tx, created.id);
  });
}

/**
 * Transitions an encounter to a new lifecycle state with strict RBAC,
 * state-machine enforcement, optimistic locking (`version`), automatic
 * timestamps, appointment sync on closure, fail-closed audit, and `pg_notify`.
 */
export async function transitionEncounter(
  actor: AuthActor,
  encounterId: string,
  rawInput: TransitionEncounterInput,
  clientMeta: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<EncounterQueueItem> {
  const parsedId = uuidSchema.safeParse(encounterId);
  if (!parsedId.success) {
    throw new EncounterValidationError(
      "Invalid encounter ID format",
      "Identificador de atendimento inválido.",
    );
  }

  const input = transitionEncounterInputSchema.parse(rawInput);
  const now = new Date();

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(encounters)
      .where(eq(encounters.id, parsedId.data))
      .limit(1);

    if (existing === undefined) {
      throw new EncounterNotFoundError(parsedId.data);
    }

    assertAuthorized(actor, "encounters", "update", {
      recordOwnerProfessionalId: existing.professionalId,
    });

    if (existing.version !== input.version) {
      throw new OptimisticLockError(existing.id, input.version);
    }

    assertValidEncounterTransition(existing.status, input.targetStatus);

    const timestampPatch: {
      calledAt?: Date;
      startedAt?: Date;
      finishedAt?: Date;
    } = {};

    if (input.targetStatus === "CALLED") {
      timestampPatch.calledAt = now;
    } else if (input.targetStatus === "IN_PROGRESS") {
      timestampPatch.startedAt = now;
    } else if (input.targetStatus === "FINISHED") {
      timestampPatch.finishedAt = now;
    }

    const [updated] = await tx
      .update(encounters)
      .set({
        status: input.targetStatus,
        ...timestampPatch,
        version: sql`${encounters.version} + 1`,
        updatedAt: now,
      })
      .where(
        and(eq(encounters.id, existing.id), eq(encounters.version, input.version)),
      )
      .returning();

    if (updated === undefined) {
      throw new OptimisticLockError(existing.id, input.version);
    }

    const syncContext = { actorId: actor.userId, actorRole: resolveActorRole(actor), clientMeta, now };
    await syncAppointmentWithClosedEncounter(tx, updated, syncContext);

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "ENCOUNTER_STATUS_CHANGE",
      resourceType: "encounter",
      resourceId: updated.id,
      patientId: updated.patientId,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: {
        fromStatus: existing.status,
        toStatus: updated.status,
        previousVersion: existing.version,
        version: updated.version,
        hasReason: input.reason !== undefined,
      },
    });

    await emitQueueNotification(tx, {
      type: "ENCOUNTER_UPDATED",
      encounterId: updated.id,
      professionalId: updated.professionalId,
      roomId: updated.roomId,
      status: updated.status,
      version: updated.version,
      timestamp: now.toISOString(),
    });

    return loadHydratedEncounter(tx, updated.id);
  });
}

/**
 * Re-routes an encounter (`Encaminhamento` / `Reencaminhamento`) to another
 * professional, room, or priority level while in `WAITING` or `CALLED` status,
 * resetting status to `WAITING`, enforcing optimistic locking (`version`),
 * recording fail-closed audit, and emitting `ENCOUNTER_REASSIGNED`.
 */
export async function reassignEncounter(
  actor: AuthActor,
  encounterId: string,
  rawInput: ReassignEncounterInput,
  clientMeta: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<EncounterQueueItem> {
  const parsedId = uuidSchema.safeParse(encounterId);
  if (!parsedId.success) {
    throw new EncounterValidationError(
      "Invalid encounter ID format",
      "Identificador de atendimento inválido.",
    );
  }

  const input = reassignEncounterInputSchema.parse(rawInput);
  const now = new Date();

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(encounters)
      .where(eq(encounters.id, parsedId.data))
      .limit(1);

    if (existing === undefined) {
      throw new EncounterNotFoundError(parsedId.data);
    }

    assertAuthorized(actor, "encounters", "update", {
      recordOwnerProfessionalId: existing.professionalId,
    });

    if (existing.version !== input.version) {
      throw new OptimisticLockError(existing.id, input.version);
    }

    if (!canReassignEncounter(existing.status)) {
      throw new InvalidTransitionError(
        existing.status,
        "WAITING",
        "Somente atendimentos aguardando ou chamados podem ser reencaminhados.",
      );
    }

    const nextProfessionalId = input.professionalId ?? existing.professionalId;
    const nextRoomId = input.roomId ?? existing.roomId;
    const nextPriorityLevel = input.priorityLevel ?? existing.priorityLevel;

    const [updated] = await tx
      .update(encounters)
      .set({
        professionalId: nextProfessionalId,
        roomId: nextRoomId,
        priorityLevel: nextPriorityLevel,
        status: "WAITING",
        calledAt: null,
        version: sql`${encounters.version} + 1`,
        updatedAt: now,
      })
      .where(
        and(eq(encounters.id, existing.id), eq(encounters.version, input.version)),
      )
      .returning();

    if (updated === undefined) {
      throw new OptimisticLockError(existing.id, input.version);
    }

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "ENCOUNTER_REASSIGNED",
      resourceType: "encounter",
      resourceId: updated.id,
      patientId: updated.patientId,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: {
        previousProfessionalId: existing.professionalId,
        professionalId: updated.professionalId,
        previousRoomId: existing.roomId,
        roomId: updated.roomId,
        previousPriorityLevel: existing.priorityLevel,
        priorityLevel: updated.priorityLevel,
        previousStatus: existing.status,
        status: updated.status,
        previousVersion: existing.version,
        version: updated.version,
        hasReason: input.reason !== undefined,
      },
    });

    const notificationPayload =
      existing.professionalId !== updated.professionalId
        ? {
            type: "ENCOUNTER_REASSIGNED" as const,
            encounterId: updated.id,
            professionalId: updated.professionalId,
            previousProfessionalId: existing.professionalId,
            roomId: updated.roomId,
            status: updated.status,
            version: updated.version,
            timestamp: now.toISOString(),
          }
        : {
            type: "ENCOUNTER_REASSIGNED" as const,
            encounterId: updated.id,
            professionalId: updated.professionalId,
            roomId: updated.roomId,
            status: updated.status,
            version: updated.version,
            timestamp: now.toISOString(),
          };

    await emitQueueNotification(tx, notificationPayload);

    return loadHydratedEncounter(tx, updated.id);
  });
}

function extractPgErrorCode(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) {
    return undefined;
  }
  if ("code" in error && typeof error.code === "string") {
    return error.code;
  }
  if ("cause" in error && typeof error.cause === "object" && error.cause !== null) {
    if ("code" in error.cause && typeof error.cause.code === "string") {
      return error.cause.code;
    }
  }
  return undefined;
}

/**
 * Maps encounter domain and validation errors to RFC 7807 JSON responses
 * with safe pt-BR messages and zero PII/PHI leakage.
 */
export function mapEncounterRouteError(error: unknown): NextResponse {
  if (error instanceof AuthorizationError) {
    return NextResponse.json(
      {
        type: "about:blank",
        title: "Forbidden",
        status: error.statusCode,
        code: error.code,
        detail: error.userMessagePtBr,
      },
      { status: error.statusCode, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (error instanceof EncounterNotFoundError) {
    return NextResponse.json(
      {
        type: "about:blank",
        title: "Not Found",
        status: error.statusCode,
        code: error.code,
        detail: error.userMessagePtBr,
      },
      { status: error.statusCode, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (
    error instanceof OptimisticLockError ||
    error instanceof EncounterConflictError ||
    error instanceof InvalidAppointmentTransitionError
  ) {
    return NextResponse.json(
      {
        type: "about:blank",
        title: "Conflict",
        status: error.statusCode,
        code: error.code,
        detail: error.userMessagePtBr,
      },
      { status: error.statusCode, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (error instanceof InvalidTransitionError || error instanceof AppointmentNotTodayError) {
    return NextResponse.json(
      {
        type: "about:blank",
        title: "Unprocessable Entity",
        status: error.statusCode,
        code: error.code,
        detail: error.userMessagePtBr,
      },
      { status: error.statusCode, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (error instanceof EncounterValidationError) {
    return NextResponse.json(
      {
        type: "about:blank",
        title: "Bad Request",
        status: error.statusCode,
        code: error.code,
        detail: error.userMessagePtBr,
      },
      { status: error.statusCode, headers: { "Cache-Control": "no-store" } },
    );
  }

  if (error instanceof z.ZodError) {
    return NextResponse.json(
      {
        type: "about:blank",
        title: "Bad Request",
        status: 400,
        code: "VALIDATION_ERROR",
        detail: "Dados inválidos na solicitação.",
        errors: error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }

  const pgCode = extractPgErrorCode(error);
  if (pgCode === "23503") {
    return NextResponse.json(
      {
        type: "about:blank",
        title: "Bad Request",
        status: 400,
        code: "INVALID_REFERENCE",
        detail: "Referência de paciente, profissional, especialidade ou consultório inválida.",
      },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }
  if (pgCode === "23505") {
    return NextResponse.json(
      {
        type: "about:blank",
        title: "Conflict",
        status: 409,
        code: "ENCOUNTER_CONFLICT",
        detail: "Este agendamento já possui um atendimento registrado.",
      },
      { status: 409, headers: { "Cache-Control": "no-store" } },
    );
  }

  logger.error("Unhandled error in encounters API route", {
    errorName: error instanceof Error ? error.name : "UnknownError",
    pgCode: pgCode ?? null,
  });

  return NextResponse.json(
    {
      type: "about:blank",
      title: "Internal Server Error",
      status: 500,
      code: "INTERNAL_ERROR",
      detail: "Erro interno ao processar o atendimento.",
    },
    { status: 500, headers: { "Cache-Control": "no-store" } },
  );
}
