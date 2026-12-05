import { and, asc, eq, gt, gte, lt, lte, ne, notInArray, sql } from "drizzle-orm";
import { getDb } from "@/db";
import type { AppDatabase } from "@/db";
import {
  appointments,
  encounters,
  internalReferrals,
  patients,
  professionals,
  professionalSpecialties,
  rooms,
  specialties,
  users,
} from "@/db/schema";
import type {
  Appointment,
  AppointmentStatus,
  AppointmentType,
  CouncilType,
  RecordDomain,
  RoomType,
} from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import type { DbOrTx } from "@/lib/audit/audit-service";
import { findBlockingReason, findRoomConflict } from "@/lib/appointments/booking-guards";
import { assertAuthorized, AuthorizationError } from "@/lib/auth/rbac";
import { hasRole } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { emitQueueNotification } from "@/lib/encounters/sse-hub";
import {
  appointmentIdParamSchema,
  createAppointmentSchema,
  listAppointmentsQuerySchema,
  resolveAppointmentDateRange,
  updateAppointmentSchema,
} from "./appointment-schemas";
import type {
  CreateAppointmentInput,
  ListAppointmentsQueryInput,
  UpdateAppointmentInput,
} from "./appointment-schemas";

const INACTIVE_APPOINTMENT_STATUSES: readonly AppointmentStatus[] = [
  "CANCELLED",
  "NO_SHOW",
];

const VALID_APPOINTMENT_TRANSITIONS: Readonly<
  Record<AppointmentStatus, readonly AppointmentStatus[]>
> = {
  SCHEDULED: ["CONFIRMED", "CANCELLED", "NO_SHOW"],
  CONFIRMED: ["CANCELLED", "NO_SHOW"],
  CHECKED_IN: [],
  CANCELLED: [],
  NO_SHOW: [],
  COMPLETED: [],
};

async function assertRoomAndCalendarAvailable(
  tx: DbOrTx,
  slot: {
    readonly professionalId: string;
    readonly roomId: string | null;
    readonly start: Date;
    readonly end: Date;
    readonly excludeAppointmentId?: string;
  },
): Promise<void> {
  const reason = await findBlockingReason(tx, slot.professionalId, slot.start, slot.end);
  if (reason !== null) {
    throw new AppointmentValidationError(
      "Requested slot falls inside a calendar block",
      `Horário bloqueado na agenda: ${reason}. Use encaixe para agendar mesmo assim.`,
    );
  }

  if (slot.roomId !== null) {
    const conflictingId = await findRoomConflict(
      tx,
      slot.roomId,
      slot.start,
      slot.end,
      slot.excludeAppointmentId,
    );
    if (conflictingId !== null) {
      throw new AppointmentValidationError(
        "Room already booked for the requested slot",
        "O consultório já está reservado neste horário. Escolha outra sala ou use encaixe.",
      );
    }
  }
}

/**
 * Typed 409 Conflict error raised when a professional already has an overlapping
 * active appointment and `allowOverlap` (`encaixe`) is not enabled, or on version conflict.
 */
export class ScheduleConflictError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "SCHEDULE_CONFLICT" as const;
  public readonly userMessagePtBr: string;
  public readonly conflictingAppointmentId: string | null;

  constructor(params?: {
    message?: string;
    userMessagePtBr?: string;
    conflictingAppointmentId?: string | null;
  }) {
    super(
      params?.message ??
        "Professional already has an overlapping appointment in the requested time range",
    );
    this.name = "ScheduleConflictError";
    this.userMessagePtBr =
      params?.userMessagePtBr ??
      "Já existe um agendamento ativo para este profissional neste horário. Utilize a opção de encaixe para confirmar.";
    this.conflictingAppointmentId = params?.conflictingAppointmentId ?? null;
  }
}

/**
 * Typed 404 Not Found error raised when an appointment ID does not exist.
 */
export class AppointmentNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "APPOINTMENT_NOT_FOUND" as const;
  public readonly appointmentId: string;
  public readonly userMessagePtBr: string;

  constructor(appointmentId: string) {
    super(`Appointment ${appointmentId} not found`);
    this.name = "AppointmentNotFoundError";
    this.appointmentId = appointmentId;
    this.userMessagePtBr = "Agendamento não encontrado.";
  }
}

/**
 * Typed 409 Conflict error raised when an appointment status transition or mutation
 * is not permitted by the appointment state machine.
 */
export class InvalidAppointmentTransitionError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "INVALID_APPOINTMENT_TRANSITION" as const;
  public readonly fromStatus: AppointmentStatus;
  public readonly toStatus: AppointmentStatus;
  public readonly userMessagePtBr: string;

  constructor(params: {
    fromStatus: AppointmentStatus;
    toStatus: AppointmentStatus;
    message?: string;
    userMessagePtBr?: string;
  }) {
    super(
      params.message ??
        `Invalid appointment status transition from ${params.fromStatus} to ${params.toStatus}`,
    );
    this.name = "InvalidAppointmentTransitionError";
    this.fromStatus = params.fromStatus;
    this.toStatus = params.toStatus;
    this.userMessagePtBr =
      params.userMessagePtBr ??
      "Transição de status não permitida para este agendamento.";
  }
}

/**
 * Typed 422 Unprocessable Entity error for domain-level appointment validation failures.
 */
export class AppointmentValidationError extends Error {
  public readonly statusCode = 422 as const;
  public readonly code = "VALIDATION_ERROR" as const;
  public readonly userMessagePtBr: string;

  constructor(message: string, userMessagePtBr: string) {
    super(message);
    this.name = "AppointmentValidationError";
    this.userMessagePtBr = userMessagePtBr;
  }
}

export function assertValidAppointmentTransition(
  fromStatus: AppointmentStatus,
  toStatus: AppointmentStatus,
): void {
  if (fromStatus === toStatus) {
    return;
  }

  const allowedTargets = VALID_APPOINTMENT_TRANSITIONS[fromStatus];
  if (!allowedTargets.includes(toStatus)) {
    throw new InvalidAppointmentTransitionError({
      fromStatus,
      toStatus,
    });
  }
}

export interface CatalogSpecialtyItem {
  readonly id: string;
  readonly code: string;
  readonly namePt: string;
  readonly recordDomain: RecordDomain;
  readonly defaultDurationMin: number;
}

export interface CatalogRoomItem {
  readonly id: string;
  readonly code: string;
  readonly namePt: string;
  readonly roomType: RoomType;
}

export interface CatalogProfessionalItem {
  readonly id: string;
  readonly userId: string;
  readonly displayName: string;
  readonly councilType: CouncilType;
  readonly councilNumber: string;
  readonly councilUf: string;
  readonly defaultRoomId: string | null;
  readonly signatureTitlePt: string;
  readonly specialtyIds: readonly string[];
}

export interface ClinicCatalog {
  readonly specialties: readonly CatalogSpecialtyItem[];
  readonly rooms: readonly CatalogRoomItem[];
  readonly professionals: readonly CatalogProfessionalItem[];
}

export interface AppointmentListItem {
  readonly id: string;
  readonly patientId: string;
  readonly patientDisplayName: string;
  readonly professionalId: string;
  readonly professionalName: string;
  readonly specialtyId: string;
  readonly specialtyName: string;
  readonly roomId: string | null;
  readonly roomName: string | null;
  readonly scheduledStart: Date;
  readonly scheduledEnd: Date;
  readonly appointmentType: AppointmentType;
  readonly isWalkIn: boolean;
  readonly status: AppointmentStatus;
  readonly notes: string | null;
  readonly cancellationReason: string | null;
  readonly version: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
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

/**
 * Returns active specialties, rooms, and professionals (with linked specialty IDs)
 * for agenda and reception UI selectors.
 */
export async function getClinicCatalog(
  actor: AuthActor,
  db: AppDatabase = getDb(),
): Promise<ClinicCatalog> {
  assertAuthorized(actor, "appointments", "read");

  const [activeSpecialties, activeRooms, activeProfessionals, specialtyLinks] =
    await Promise.all([
      db
        .select({
          id: specialties.id,
          code: specialties.code,
          namePt: specialties.namePt,
          recordDomain: specialties.recordDomain,
          defaultDurationMin: specialties.defaultDurationMin,
        })
        .from(specialties)
        .where(eq(specialties.isActive, true))
        .orderBy(asc(specialties.namePt)),
      db
        .select({
          id: rooms.id,
          code: rooms.code,
          namePt: rooms.namePt,
          roomType: rooms.roomType,
        })
        .from(rooms)
        .where(eq(rooms.isActive, true))
        .orderBy(asc(rooms.namePt)),
      db
        .select({
          id: professionals.id,
          userId: professionals.userId,
          displayName: users.fullName,
          councilType: professionals.councilType,
          councilNumber: professionals.councilNumber,
          councilUf: professionals.councilUf,
          defaultRoomId: professionals.defaultRoomId,
          signatureTitlePt: professionals.signatureTitlePt,
        })
        .from(professionals)
        .innerJoin(users, eq(professionals.userId, users.id))
        .where(and(eq(professionals.isActive, true), eq(users.isActive, true)))
        .orderBy(asc(users.fullName)),
      db
        .select({
          professionalId: professionalSpecialties.professionalId,
          specialtyId: professionalSpecialties.specialtyId,
        })
        .from(professionalSpecialties)
        .innerJoin(specialties, eq(professionalSpecialties.specialtyId, specialties.id))
        .where(eq(specialties.isActive, true)),
    ]);

  const specialtiesByProfessional = new Map<string, string[]>();
  for (const link of specialtyLinks) {
    const existing = specialtiesByProfessional.get(link.professionalId);
    if (existing !== undefined) {
      existing.push(link.specialtyId);
    } else {
      specialtiesByProfessional.set(link.professionalId, [link.specialtyId]);
    }
  }

  const catalogProfessionals: CatalogProfessionalItem[] = activeProfessionals.map(
    (prof) => ({
      id: prof.id,
      userId: prof.userId,
      displayName: prof.displayName,
      councilType: prof.councilType,
      councilNumber: prof.councilNumber,
      councilUf: prof.councilUf,
      defaultRoomId: prof.defaultRoomId,
      signatureTitlePt: prof.signatureTitlePt,
      specialtyIds: specialtiesByProfessional.get(prof.id) ?? [],
    }),
  );

  return {
    specialties: activeSpecialties,
    rooms: activeRooms,
    professionals: catalogProfessionals,
  };
}

/**
 * Lists appointments within the requested date range (defaulting to today in `America/Bahia`).
 * Enforces RBAC (`appointments`, `read`) and scopes non-admin/non-secretary clinicians to
 * their own `professionalId`.
 */
export async function listAppointments(
  actor: AuthActor,
  rawFilters: ListAppointmentsQueryInput = {},
  db: AppDatabase = getDb(),
): Promise<AppointmentListItem[]> {
  const filters = listAppointmentsQuerySchema.parse(rawFilters);

  const canReadAll = hasRole(actor, "SECRETARY") || hasRole(actor, "ADMIN");
  let effectiveProfessionalId = filters.professionalId;

  if (canReadAll) {
    assertAuthorized(actor, "appointments", "read");
  } else {
    if (filters.professionalId !== undefined) {
      assertAuthorized(actor, "appointments", "read", {
        recordOwnerProfessionalId: filters.professionalId,
      });
      effectiveProfessionalId = filters.professionalId;
    } else {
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
      effectiveProfessionalId = actor.professionalId;
    }
  }

  const { rangeStart, rangeEnd } = resolveAppointmentDateRange(filters);
  if (rangeEnd.getTime() < rangeStart.getTime()) {
    throw new AppointmentValidationError(
      "endDate must be greater than or equal to startDate",
      "A data final deve ser igual ou posterior à data inicial.",
    );
  }

  const conditions = [
    gte(appointments.scheduledStart, rangeStart),
    lte(appointments.scheduledStart, rangeEnd),
  ];

  if (effectiveProfessionalId !== undefined) {
    conditions.push(eq(appointments.professionalId, effectiveProfessionalId));
  }
  if (filters.specialtyId !== undefined) {
    conditions.push(eq(appointments.specialtyId, filters.specialtyId));
  }
  if (filters.status !== undefined) {
    conditions.push(eq(appointments.status, filters.status));
  }

  const rows = await db
    .select({
      id: appointments.id,
      patientId: appointments.patientId,
      patientFullName: patients.fullName,
      patientSocialName: patients.socialName,
      professionalId: appointments.professionalId,
      professionalName: users.fullName,
      specialtyId: appointments.specialtyId,
      specialtyName: specialties.namePt,
      roomId: appointments.roomId,
      roomName: rooms.namePt,
      scheduledStart: appointments.scheduledStart,
      scheduledEnd: appointments.scheduledEnd,
      appointmentType: appointments.appointmentType,
      status: appointments.status,
      notesReception: appointments.notesReception,
      cancellationReason: appointments.cancellationReason,
      version: appointments.version,
      createdAt: appointments.createdAt,
      updatedAt: appointments.updatedAt,
    })
    .from(appointments)
    .innerJoin(patients, eq(appointments.patientId, patients.id))
    .innerJoin(professionals, eq(appointments.professionalId, professionals.id))
    .innerJoin(users, eq(professionals.userId, users.id))
    .innerJoin(specialties, eq(appointments.specialtyId, specialties.id))
    .leftJoin(rooms, eq(appointments.roomId, rooms.id))
    .where(and(...conditions))
    .orderBy(asc(appointments.scheduledStart), asc(appointments.createdAt));

  return rows.map((row) => ({
    id: row.id,
    patientId: row.patientId,
    patientDisplayName: resolvePatientDisplayName(
      row.patientFullName,
      row.patientSocialName,
    ),
    professionalId: row.professionalId,
    professionalName: row.professionalName,
    specialtyId: row.specialtyId,
    specialtyName: row.specialtyName,
    roomId: row.roomId,
    roomName: row.roomName,
    scheduledStart: row.scheduledStart,
    scheduledEnd: row.scheduledEnd,
    appointmentType: row.appointmentType,
    isWalkIn: row.appointmentType === "WALK_IN",
    status: row.status,
    notes: row.notesReception,
    cancellationReason: row.cancellationReason,
    version: row.version,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }));
}

/**
 * Creates a new appointment (regular or walk-in / `encaixe`) inside a PostgreSQL transaction
 * with fail-closed audit logging and professional schedule overlap detection.
 */
export async function createAppointment(
  actor: AuthActor,
  rawInput: CreateAppointmentInput,
  clientMeta?: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<Appointment> {
  assertAuthorized(actor, "appointments", "create");

  const parsed = createAppointmentSchema.parse(rawInput);
  const appointmentType: AppointmentType =
    parsed.appointmentType ?? (parsed.isWalkIn === true ? "WALK_IN" : "FIRST_VISIT");
  const allowOverlap = parsed.allowOverlap === true;
  const isWalkIn = parsed.isWalkIn === true || appointmentType === "WALK_IN";

  return db.transaction(async (tx) => {
    // Serialize concurrent bookings for the same professional to prevent race-condition double-booking.
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${parsed.professionalId}, 0))`,
    );

    if (!allowOverlap) {
      const [overlapping] = await tx
        .select({ id: appointments.id })
        .from(appointments)
        .where(
          and(
            eq(appointments.professionalId, parsed.professionalId),
            notInArray(appointments.status, [...INACTIVE_APPOINTMENT_STATUSES]),
            lt(appointments.scheduledStart, parsed.scheduledEnd),
            gt(appointments.scheduledEnd, parsed.scheduledStart),
          ),
        )
        .limit(1);

      if (overlapping !== undefined) {
        throw new ScheduleConflictError({
          conflictingAppointmentId: overlapping.id,
        });
      }

      await assertRoomAndCalendarAvailable(tx, {
        professionalId: parsed.professionalId,
        roomId: parsed.roomId ?? null,
        start: parsed.scheduledStart,
        end: parsed.scheduledEnd,
      });
    }

    const id = generateUuidV7();
    const [created] = await tx
      .insert(appointments)
      .values({
        id,
        patientId: parsed.patientId,
        professionalId: parsed.professionalId,
        specialtyId: parsed.specialtyId,
        roomId: parsed.roomId ?? null,
        scheduledStart: parsed.scheduledStart,
        scheduledEnd: parsed.scheduledEnd,
        appointmentType,
        status: "SCHEDULED",
        notesReception: parsed.notes ?? null,
        createdBy: actor.userId,
      })
      .returning();

    if (created === undefined) {
      throw new Error("Appointment insert returned no row");
    }

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "APPOINTMENT_CREATE",
      resourceType: "appointment",
      resourceId: created.id,
      patientId: created.patientId,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        professionalId: created.professionalId,
        specialtyId: created.specialtyId,
        roomId: created.roomId,
        appointmentType: created.appointmentType,
        isWalkIn,
        allowOverlap,
        status: created.status,
        scheduledStart: created.scheduledStart.toISOString(),
        scheduledEnd: created.scheduledEnd.toISOString(),
        referralId: parsed.referralId ?? null,
      },
    });

    if (parsed.referralId !== undefined) {
      const [existingReferral] = await tx
        .select()
        .from(internalReferrals)
        .where(eq(internalReferrals.id, parsed.referralId))
        .for("update")
        .limit(1);

      if (existingReferral !== undefined && existingReferral.status === "PENDING") {
        const resolvedAt = new Date();
        await tx
          .update(internalReferrals)
          .set({
            status: "SCHEDULED",
            resolvedByUserId: actor.userId,
            resolvedAt,
          })
          .where(eq(internalReferrals.id, existingReferral.id));

        await recordAuditEvent(tx, {
          actorId: actor.userId,
          actorRole: resolveActorRole(actor),
          action: "INTERNAL_REFERRAL_RESOLVED",
          resourceType: "internal_referral",
          resourceId: existingReferral.id,
          patientId: existingReferral.patientId,
          ipAddress: clientMeta?.ipAddress ?? null,
          userAgent: clientMeta?.userAgent ?? null,
          metadata: {
            previousStatus: existingReferral.status,
            status: "SCHEDULED",
            kind: existingReferral.kind,
            appointmentId: created.id,
          },
        });

        if (existingReferral.sourceEncounterId !== null) {
          const [sourceEncounter] = await tx
            .select({
              id: encounters.id,
              professionalId: encounters.professionalId,
              roomId: encounters.roomId,
              status: encounters.status,
              version: encounters.version,
            })
            .from(encounters)
            .where(eq(encounters.id, existingReferral.sourceEncounterId))
            .limit(1);

          if (sourceEncounter !== undefined) {
            await emitQueueNotification(tx, {
              type: "ENCOUNTER_UPDATED",
              encounterId: sourceEncounter.id,
              professionalId: sourceEncounter.professionalId,
              roomId: sourceEncounter.roomId,
              status: sourceEncounter.status,
              version: sourceEncounter.version,
              timestamp: resolvedAt.toISOString(),
            });
          }
        }
      }
    }

    return created;
  });
}

/**
 * Updates an appointment (rescheduling, room/professional reassignment, administrative notes,
 * or status transition to `CONFIRMED`, `CANCELLED`, or `NO_SHOW`) inside a PostgreSQL transaction
 * with row-level locking (`FOR UPDATE`) and fail-closed audit logging.
 */
export async function updateAppointment(
  actor: AuthActor,
  rawAppointmentId: string,
  rawInput: UpdateAppointmentInput,
  clientMeta?: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<Appointment> {
  assertAuthorized(actor, "appointments", "update");

  const { id: appointmentId } = appointmentIdParamSchema.parse({ id: rawAppointmentId });
  const parsed = updateAppointmentSchema.parse(rawInput);

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(appointments)
      .where(eq(appointments.id, appointmentId))
      .for("update");

    if (existing === undefined) {
      throw new AppointmentNotFoundError(appointmentId);
    }

    if (parsed.version !== undefined && existing.version !== parsed.version) {
      throw new ScheduleConflictError({
        message: `Optimistic lock version mismatch for appointment ${appointmentId}`,
        userMessagePtBr:
          "Este agendamento foi alterado por outro usuário. Atualize a agenda e tente novamente.",
        conflictingAppointmentId: existing.id,
      });
    }

    const nextStatus: AppointmentStatus = parsed.status ?? existing.status;
    if (nextStatus !== existing.status) {
      assertValidAppointmentTransition(existing.status, nextStatus);
    }

    const isLockedStatus =
      existing.status === "CHECKED_IN" ||
      existing.status === "CANCELLED" ||
      existing.status === "NO_SHOW" ||
      existing.status === "COMPLETED";

    if (isLockedStatus) {
      throw new InvalidAppointmentTransitionError({
        fromStatus: existing.status,
        toStatus: nextStatus,
        message: `Appointment ${appointmentId} in status ${existing.status} cannot be modified`,
        userMessagePtBr:
          "Este agendamento não pode mais ser alterado no status atual.",
      });
    }

    const nextProfessionalId = parsed.professionalId ?? existing.professionalId;
    const nextSpecialtyId = parsed.specialtyId ?? existing.specialtyId;
    const nextRoomId = parsed.roomId !== undefined ? parsed.roomId : existing.roomId;
    const nextScheduledStart = parsed.scheduledStart ?? existing.scheduledStart;
    const nextScheduledEnd = parsed.scheduledEnd ?? existing.scheduledEnd;
    const nextAppointmentType: AppointmentType =
      parsed.appointmentType ??
      (parsed.isWalkIn === true ? "WALK_IN" : existing.appointmentType);
    const nextNotesReception =
      parsed.notes !== undefined ? parsed.notes : existing.notesReception;
    const nextCancellationReason =
      parsed.cancellationReason !== undefined
        ? parsed.cancellationReason
        : existing.cancellationReason;

    if (nextScheduledEnd.getTime() <= nextScheduledStart.getTime()) {
      throw new AppointmentValidationError(
        "scheduledEnd must be greater than scheduledStart",
        "O horário de término deve ser posterior ao horário de início.",
      );
    }

    const scheduleChanged =
      nextProfessionalId !== existing.professionalId ||
      nextRoomId !== existing.roomId ||
      nextScheduledStart.getTime() !== existing.scheduledStart.getTime() ||
      nextScheduledEnd.getTime() !== existing.scheduledEnd.getTime();

    const isActiveTargetStatus = !INACTIVE_APPOINTMENT_STATUSES.includes(nextStatus);

    if (scheduleChanged && isActiveTargetStatus && parsed.allowOverlap !== true) {
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${nextProfessionalId}, 0))`,
      );

      const [overlapping] = await tx
        .select({ id: appointments.id })
        .from(appointments)
        .where(
          and(
            eq(appointments.professionalId, nextProfessionalId),
            ne(appointments.id, appointmentId),
            notInArray(appointments.status, [...INACTIVE_APPOINTMENT_STATUSES]),
            lt(appointments.scheduledStart, nextScheduledEnd),
            gt(appointments.scheduledEnd, nextScheduledStart),
          ),
        )
        .limit(1);

      if (overlapping !== undefined) {
        throw new ScheduleConflictError({
          conflictingAppointmentId: overlapping.id,
        });
      }

      await assertRoomAndCalendarAvailable(tx, {
        professionalId: nextProfessionalId,
        roomId: nextRoomId,
        start: nextScheduledStart,
        end: nextScheduledEnd,
        excludeAppointmentId: appointmentId,
      });
    }

    const [updated] = await tx
      .update(appointments)
      .set({
        professionalId: nextProfessionalId,
        specialtyId: nextSpecialtyId,
        roomId: nextRoomId,
        scheduledStart: nextScheduledStart,
        scheduledEnd: nextScheduledEnd,
        appointmentType: nextAppointmentType,
        status: nextStatus,
        notesReception: nextNotesReception,
        cancellationReason: nextCancellationReason,
        version: existing.version + 1,
        updatedAt: new Date(),
      })
      .where(eq(appointments.id, appointmentId))
      .returning();

    if (updated === undefined) {
      throw new AppointmentNotFoundError(appointmentId);
    }

    const statusChanged = updated.status !== existing.status;

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: statusChanged ? "APPOINTMENT_STATUS_CHANGE" : "APPOINTMENT_UPDATE",
      resourceType: "appointment",
      resourceId: updated.id,
      patientId: updated.patientId,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        previousStatus: existing.status,
        nextStatus: updated.status,
        version: updated.version,
        scheduleChanged,
        professionalChanged: updated.professionalId !== existing.professionalId,
        roomChanged: updated.roomId !== existing.roomId,
        allowOverlap: parsed.allowOverlap === true,
      },
    });

    return updated;
  });
}
