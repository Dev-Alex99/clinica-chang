import { and, eq, ilike, ne, or } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import type { AppDatabase } from "@/db";
import { professionalSpecialties, rooms, specialties } from "@/db/schema";
import type { Room, Specialty } from "@/db/schema";
import { ROOM_TYPES } from "@/db/schema/enums";
import type { RecordDomain } from "@/db/schema/enums";
import { generateUuidV7 } from "@/db/uuid";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { assertAuthorized, AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { payloadSchemaKeyFor } from "@/lib/clinical/specialty-form-key";
import { createSpecialtySchema, updateSpecialtySchema } from "./specialty-schemas";
import type { CreateSpecialtyInput, UpdateSpecialtyInput } from "./specialty-schemas";

export const toggleRoomActiveSchema = z.object({
  roomId: z.string().uuid("ID da sala inválido."),
  isActive: z.boolean(),
});

export const createRoomSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome da sala.").max(120),
  description: z.string().trim().max(300).optional(),
  code: z.string().trim().min(2).max(20).optional(),
  roomType: z.enum(ROOM_TYPES).optional().default("GENERAL"),
});

export type CreateRoomInput = z.input<typeof createRoomSchema>;

const ROOM_ID_SCHEMA = z.string().uuid("ID da sala inválido.");
const SPECIALTY_ID_SCHEMA = z.string().uuid("ID da especialidade inválido.");

export const updateRoomSchema = z
  .object({
    name: z.string().trim().min(2, "Informe o nome da sala.").max(120).optional(),
    description: z.string().trim().max(300).optional(),
    code: z.string().trim().min(2).max(20).optional(),
    roomType: z.enum(ROOM_TYPES).optional(),
    isActive: z.boolean().optional(),
  })
  .refine(
    (value) =>
      value.name !== undefined ||
      value.description !== undefined ||
      value.code !== undefined ||
      value.roomType !== undefined ||
      value.isActive !== undefined,
    { message: "Informe ao menos uma alteração para a sala." },
  );

export type UpdateRoomInput = z.input<typeof updateRoomSchema>;

export class RoomNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "ROOM_NOT_FOUND" as const;
  public readonly roomId: string;
  public readonly userMessagePtBr = "Sala não encontrada.";

  constructor(roomId: string) {
    super(`Room ${roomId} not found`);
    this.name = "RoomNotFoundError";
    this.roomId = roomId;
  }
}

export class RoomAlreadyExistsError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "ROOM_ALREADY_EXISTS" as const;
  public readonly roomName: string;
  public readonly userMessagePtBr = "Já existe uma sala cadastrada com este nome ou código.";

  constructor(roomName: string) {
    super(`Room already exists: ${roomName}`);
    this.name = "RoomAlreadyExistsError";
    this.roomName = roomName;
  }
}

export class SpecialtyNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "SPECIALTY_NOT_FOUND" as const;
  public readonly specialtyId: string;
  public readonly userMessagePtBr = "Especialidade não encontrada.";

  constructor(specialtyId: string) {
    super(`Specialty ${specialtyId} not found`);
    this.name = "SpecialtyNotFoundError";
    this.specialtyId = specialtyId;
  }
}

export class SpecialtyAlreadyExistsError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "SPECIALTY_ALREADY_EXISTS" as const;
  public readonly specialtyName: string;
  public readonly userMessagePtBr =
    "Já existe uma especialidade cadastrada com este nome ou código.";

  constructor(specialtyName: string) {
    super(`Specialty already exists: ${specialtyName}`);
    this.name = "SpecialtyAlreadyExistsError";
    this.specialtyName = specialtyName;
  }
}

export class AdminResourceInUseError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "ADMIN_RESOURCE_IN_USE" as const;
  public readonly resourceType: "room" | "specialty";
  public readonly resourceId: string;
  public readonly userMessagePtBr: string;

  constructor(
    resourceType: "room" | "specialty",
    resourceId: string,
    userMessagePtBr?: string,
  ) {
    super(`Admin ${resourceType} ${resourceId} is in use and cannot be deleted`);
    this.name = "AdminResourceInUseError";
    this.resourceType = resourceType;
    this.resourceId = resourceId;
    this.userMessagePtBr =
      userMessagePtBr ??
      (resourceType === "room"
        ? "Esta sala já possui agendamentos, atendimentos ou profissionais vinculados e não pode ser excluída permanentemente. Utilize 'Inativar' para desabilitá-la."
        : "Esta especialidade já possui agendamentos, atendimentos, prontuários ou profissionais vinculados e não pode ser excluída permanentemente. Utilize 'Inativar' para desabilitá-la.");
  }
}

function resolveActorRole(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

/**
 * Activates or deactivates a clinic room with fail-closed audit logging.
 * Strictly `ADMIN`-only (`clinic_config:update`).
 */
export async function toggleRoomActive(
  actor: AuthActor,
  roomId: string,
  isActive: boolean,
  clientMeta: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<Room> {
  try {
    assertAuthorized(actor, "clinic_config", "update");
  } catch (error: unknown) {
    if (error instanceof AuthorizationError) {
      await recordAuditEvent(db, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "ACCESS_DENIED",
        resourceType: "clinic_config",
        resourceId: null,
        patientId: null,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: { reason: "Denied room toggle on clinic_config" },
      });
    }
    throw error;
  }

  const parsed = toggleRoomActiveSchema.parse({ roomId, isActive });

  return db.transaction(async (tx) => {
    const [updated] = await tx
      .update(rooms)
      .set({
        isActive: parsed.isActive,
        updatedAt: new Date(),
      })
      .where(eq(rooms.id, parsed.roomId))
      .returning();

    if (updated === undefined) {
      throw new RoomNotFoundError(parsed.roomId);
    }

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "ROOM_STATUS_UPDATED",
      resourceType: "clinic_config",
      resourceId: updated.id,
      patientId: null,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: {
        roomCode: updated.code,
        isActive: updated.isActive,
      },
    });

    return updated;
  });
}

function generateRoomCode(name: string, explicitCode?: string): string {
  if (explicitCode !== undefined && explicitCode.trim().length > 0) {
    return explicitCode.trim().toUpperCase().slice(0, 20);
  }
  const normalized = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  const prefix = normalized.length > 0 ? normalized.slice(0, 14) : "SALA";
  const suffix = generateUuidV7().replace(/-/g, "").slice(-5).toUpperCase();
  return `${prefix}-${suffix}`.slice(0, 20);
}

function isPgUniqueViolation(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  if ("code" in error && error.code === "23505") {
    return true;
  }
  if ("cause" in error) {
    return isPgUniqueViolation(error.cause);
  }
  return false;
}

function isPgForeignKeyViolation(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  if ("code" in error && error.code === "23503") {
    return true;
  }
  if ("cause" in error) {
    return isPgForeignKeyViolation(error.cause);
  }
  return false;
}

function generateSpecialtyCode(name: string, explicitCode?: string): string {
  if (explicitCode !== undefined && explicitCode.trim().length > 0) {
    return explicitCode.trim().toUpperCase().slice(0, 40);
  }
  const normalized = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

  const prefix = normalized.length > 0 ? normalized.slice(0, 32) : "ESPECIALIDADE";
  const suffix = generateUuidV7().replace(/-/g, "").slice(-6).toUpperCase();
  return `${prefix}_${suffix}`.slice(0, 40);
}

/**
 * Creates a new clinic room with duplicate name/code protection (409) and
 * fail-closed `ROOM_CREATED` audit logging. Strictly `ADMIN`-only.
 */
export async function createRoom(
  actor: AuthActor,
  input: CreateRoomInput,
  clientMeta: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<Room> {
  try {
    assertAuthorized(actor, "clinic_config", "update");
  } catch (error: unknown) {
    if (error instanceof AuthorizationError) {
      await recordAuditEvent(db, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "ACCESS_DENIED",
        resourceType: "clinic_config",
        resourceId: null,
        patientId: null,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: { reason: "Denied room creation on clinic_config" },
      });
    }
    throw error;
  }

  const parsed = createRoomSchema.parse(input);
  const roomCode = generateRoomCode(parsed.name, parsed.code);

  try {
    return await db.transaction(async (tx) => {
      const existing = await tx
        .select({ id: rooms.id })
        .from(rooms)
        .where(or(ilike(rooms.namePt, parsed.name), eq(rooms.code, roomCode)))
        .limit(1);

      if (existing.length > 0) {
        throw new RoomAlreadyExistsError(parsed.name);
      }

      const roomId = generateUuidV7();
      const [created] = await tx
        .insert(rooms)
        .values({
          id: roomId,
          code: roomCode,
          namePt: parsed.name,
          roomType: parsed.roomType,
          isActive: true,
        })
        .returning();

      if (created === undefined) {
        throw new Error("Room insert returned no row");
      }

      await recordAuditEvent(tx, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "ROOM_CREATED",
        resourceType: "clinic_config",
        resourceId: created.id,
        patientId: null,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: {
          roomCode: created.code,
          roomType: created.roomType,
          hasDescription:
            parsed.description !== undefined && parsed.description.trim().length > 0,
        },
      });

      return created;
    });
  } catch (error: unknown) {
    if (isPgUniqueViolation(error)) {
      throw new RoomAlreadyExistsError(parsed.name);
    }
    throw error;
  }
}

export interface DeletedAdminResource {
  readonly id: string;
  readonly code: string;
  readonly namePt: string;
}

/**
 * Updates a clinic room (`name`, `code`, `roomType`, `isActive`) with duplicate
 * name/code protection (409) and fail-closed `ROOM_UPDATED` audit logging.
 * Strictly `ADMIN`-only.
 */
export async function updateRoom(
  actor: AuthActor,
  roomId: string,
  input: UpdateRoomInput,
  clientMeta: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<Room> {
  try {
    assertAuthorized(actor, "clinic_config", "update");
  } catch (error: unknown) {
    if (error instanceof AuthorizationError) {
      await recordAuditEvent(db, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "ACCESS_DENIED",
        resourceType: "clinic_config",
        resourceId: null,
        patientId: null,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: { reason: "Denied room update on clinic_config" },
      });
    }
    throw error;
  }

  const validRoomId = ROOM_ID_SCHEMA.parse(roomId);
  const parsed = updateRoomSchema.parse(input);
  const normalizedCode =
    parsed.code !== undefined ? parsed.code.trim().toUpperCase().slice(0, 20) : undefined;

  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(rooms)
        .where(eq(rooms.id, validRoomId))
        .limit(1);

      if (existing === undefined) {
        throw new RoomNotFoundError(validRoomId);
      }

      const duplicateChecks: SQL[] = [];
      if (parsed.name !== undefined) {
        duplicateChecks.push(ilike(rooms.namePt, parsed.name));
      }
      if (normalizedCode !== undefined) {
        duplicateChecks.push(eq(rooms.code, normalizedCode));
      }

      if (duplicateChecks.length > 0) {
        const duplicate = await tx
          .select({ id: rooms.id })
          .from(rooms)
          .where(and(ne(rooms.id, validRoomId), or(...duplicateChecks)))
          .limit(1);

        if (duplicate.length > 0) {
          throw new RoomAlreadyExistsError(parsed.name ?? normalizedCode ?? existing.namePt);
        }
      }

      const updateValues: {
        updatedAt: Date;
        namePt?: string;
        code?: string;
        roomType?: Room["roomType"];
        isActive?: boolean;
      } = {
        updatedAt: new Date(),
      };

      const updatedFields: string[] = [];
      if (parsed.name !== undefined) {
        updateValues.namePt = parsed.name;
        updatedFields.push("name");
      }
      if (normalizedCode !== undefined) {
        updateValues.code = normalizedCode;
        updatedFields.push("code");
      }
      if (parsed.roomType !== undefined) {
        updateValues.roomType = parsed.roomType;
        updatedFields.push("roomType");
      }
      if (parsed.isActive !== undefined) {
        updateValues.isActive = parsed.isActive;
        updatedFields.push("isActive");
      }
      if (parsed.description !== undefined) {
        updatedFields.push("description");
      }

      const [updated] = await tx
        .update(rooms)
        .set(updateValues)
        .where(eq(rooms.id, validRoomId))
        .returning();

      if (updated === undefined) {
        throw new RoomNotFoundError(validRoomId);
      }

      await recordAuditEvent(tx, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "ROOM_UPDATED",
        resourceType: "clinic_config",
        resourceId: updated.id,
        patientId: null,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: {
          roomCode: updated.code,
          roomType: updated.roomType,
          isActive: updated.isActive,
          updatedFields,
          hasDescription:
            parsed.description !== undefined && parsed.description.trim().length > 0,
        },
      });

      return updated;
    });
  } catch (error: unknown) {
    if (error instanceof RoomNotFoundError || error instanceof RoomAlreadyExistsError) {
      throw error;
    }
    if (isPgUniqueViolation(error)) {
      throw new RoomAlreadyExistsError(parsed.name ?? normalizedCode ?? validRoomId);
    }
    throw error;
  }
}

/**
 * Safely deletes an unused clinic room inside a transaction with fail-closed
 * `ROOM_DELETED` audit logging. Throws `AdminResourceInUseError` (409) if the
 * room is referenced by appointments, encounters, schedules, or professionals.
 * Strictly `ADMIN`-only.
 */
export async function deleteRoom(
  actor: AuthActor,
  roomId: string,
  clientMeta: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<DeletedAdminResource> {
  try {
    assertAuthorized(actor, "clinic_config", "delete");
  } catch (error: unknown) {
    if (error instanceof AuthorizationError) {
      await recordAuditEvent(db, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "ACCESS_DENIED",
        resourceType: "clinic_config",
        resourceId: null,
        patientId: null,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: { reason: "Denied room deletion on clinic_config" },
      });
    }
    throw error;
  }

  const validRoomId = ROOM_ID_SCHEMA.parse(roomId);

  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select({
          id: rooms.id,
          code: rooms.code,
          namePt: rooms.namePt,
        })
        .from(rooms)
        .where(eq(rooms.id, validRoomId))
        .limit(1);

      if (existing === undefined) {
        throw new RoomNotFoundError(validRoomId);
      }

      const [deleted] = await tx
        .delete(rooms)
        .where(eq(rooms.id, validRoomId))
        .returning({
          id: rooms.id,
          code: rooms.code,
          namePt: rooms.namePt,
        });

      if (deleted === undefined) {
        throw new RoomNotFoundError(validRoomId);
      }

      await recordAuditEvent(tx, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "ROOM_DELETED",
        resourceType: "clinic_config",
        resourceId: deleted.id,
        patientId: null,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: {
          roomCode: deleted.code,
        },
      });

      return deleted;
    });
  } catch (error: unknown) {
    if (error instanceof RoomNotFoundError || error instanceof AdminResourceInUseError) {
      throw error;
    }
    if (isPgForeignKeyViolation(error)) {
      throw new AdminResourceInUseError("room", validRoomId);
    }
    throw error;
  }
}

/**
 * Creates a new clinic specialty with duplicate name/code protection (409) and
 * fail-closed `SPECIALTY_CREATED` audit logging. Strictly `ADMIN`-only.
 */
export async function createSpecialty(
  actor: AuthActor,
  input: CreateSpecialtyInput,
  clientMeta: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<Specialty> {
  try {
    assertAuthorized(actor, "clinic_config", "create");
  } catch (error: unknown) {
    if (error instanceof AuthorizationError) {
      await recordAuditEvent(db, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "ACCESS_DENIED",
        resourceType: "clinic_config",
        resourceId: null,
        patientId: null,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: { reason: "Denied specialty creation on clinic_config" },
      });
    }
    throw error;
  }

  const parsed = createSpecialtySchema.parse(input);
  const specialtyCode = generateSpecialtyCode(parsed.name, parsed.code);
  const recordDomain: RecordDomain =
    parsed.recordDomain ??
    (parsed.requiresCouncilType === "CRP" ? "PSYCHOLOGY" : "MEDICAL");

  try {
    return await db.transaction(async (tx) => {
      const existing = await tx
        .select({ id: specialties.id })
        .from(specialties)
        .where(
          or(ilike(specialties.namePt, parsed.name), eq(specialties.code, specialtyCode)),
        )
        .limit(1);

      if (existing.length > 0) {
        throw new SpecialtyAlreadyExistsError(parsed.name);
      }

      const specialtyId = generateUuidV7();
      const [created] = await tx
        .insert(specialties)
        .values({
          id: specialtyId,
          code: specialtyCode,
          namePt: parsed.name,
          recordDomain,
          payloadSchemaKey: payloadSchemaKeyFor(recordDomain, parsed.formKey),
          defaultDurationMin: parsed.defaultDurationMinutes,
          isActive: true,
        })
        .returning();

      if (created === undefined) {
        throw new Error("Specialty insert returned no row");
      }

      await recordAuditEvent(tx, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "SPECIALTY_CREATED",
        resourceType: "clinic_config",
        resourceId: created.id,
        patientId: null,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: {
          specialtyCode: created.code,
          recordDomain: created.recordDomain,
          payloadSchemaKey: created.payloadSchemaKey,
          defaultDurationMin: created.defaultDurationMin,
        },
      });

      return created;
    });
  } catch (error: unknown) {
    if (error instanceof SpecialtyAlreadyExistsError) {
      throw error;
    }
    if (isPgUniqueViolation(error)) {
      throw new SpecialtyAlreadyExistsError(parsed.name);
    }
    throw error;
  }
}

/**
 * Updates a clinic specialty (`name`, `defaultDurationMinutes`, `isActive`,
 * `recordDomain`) with duplicate protection (409) and fail-closed
 * `SPECIALTY_UPDATED` audit logging. Strictly `ADMIN`-only.
 */
export async function updateSpecialty(
  actor: AuthActor,
  specialtyId: string,
  input: UpdateSpecialtyInput,
  clientMeta: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<Specialty> {
  try {
    assertAuthorized(actor, "clinic_config", "update");
  } catch (error: unknown) {
    if (error instanceof AuthorizationError) {
      await recordAuditEvent(db, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "ACCESS_DENIED",
        resourceType: "clinic_config",
        resourceId: null,
        patientId: null,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: { reason: "Denied specialty update on clinic_config" },
      });
    }
    throw error;
  }

  const validSpecialtyId = SPECIALTY_ID_SCHEMA.parse(specialtyId);
  const parsed = updateSpecialtySchema.parse(input);

  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select()
        .from(specialties)
        .where(eq(specialties.id, validSpecialtyId))
        .limit(1);

      if (existing === undefined) {
        throw new SpecialtyNotFoundError(validSpecialtyId);
      }

      if (parsed.name !== undefined) {
        const duplicate = await tx
          .select({ id: specialties.id })
          .from(specialties)
          .where(
            and(
              ne(specialties.id, validSpecialtyId),
              ilike(specialties.namePt, parsed.name),
            ),
          )
          .limit(1);

        if (duplicate.length > 0) {
          throw new SpecialtyAlreadyExistsError(parsed.name);
        }
      }

      const updateValues: {
        updatedAt: Date;
        namePt?: string;
        defaultDurationMin?: number;
        isActive?: boolean;
        recordDomain?: RecordDomain;
        payloadSchemaKey?: string;
      } = {
        updatedAt: new Date(),
      };

      const updatedFields: string[] = [];
      if (parsed.name !== undefined) {
        updateValues.namePt = parsed.name;
        updatedFields.push("name");
      }
      if (parsed.defaultDurationMinutes !== undefined) {
        updateValues.defaultDurationMin = parsed.defaultDurationMinutes;
        updatedFields.push("defaultDurationMinutes");
      }
      if (parsed.isActive !== undefined) {
        updateValues.isActive = parsed.isActive;
        updatedFields.push("isActive");
      }
      if (parsed.recordDomain !== undefined) {
        updateValues.recordDomain = parsed.recordDomain;
        updatedFields.push("recordDomain");
      }
      if (parsed.recordDomain !== undefined || parsed.formKey !== undefined) {
        updateValues.payloadSchemaKey = payloadSchemaKeyFor(
          parsed.recordDomain ?? existing.recordDomain,
          parsed.formKey,
          existing.payloadSchemaKey,
        );
        updatedFields.push("payloadSchemaKey");
      }

      const [updated] = await tx
        .update(specialties)
        .set(updateValues)
        .where(eq(specialties.id, validSpecialtyId))
        .returning();

      if (updated === undefined) {
        throw new SpecialtyNotFoundError(validSpecialtyId);
      }

      await recordAuditEvent(tx, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "SPECIALTY_UPDATED",
        resourceType: "clinic_config",
        resourceId: updated.id,
        patientId: null,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: {
          specialtyCode: updated.code,
          updatedFields,
          isActive: updated.isActive,
          defaultDurationMin: updated.defaultDurationMin,
          recordDomain: updated.recordDomain,
          payloadSchemaKey: updated.payloadSchemaKey,
        },
      });

      return updated;
    });
  } catch (error: unknown) {
    if (
      error instanceof SpecialtyNotFoundError ||
      error instanceof SpecialtyAlreadyExistsError
    ) {
      throw error;
    }
    if (isPgUniqueViolation(error)) {
      throw new SpecialtyAlreadyExistsError(parsed.name ?? validSpecialtyId);
    }
    throw error;
  }
}

/**
 * Safely deletes an unused clinic specialty inside a transaction with
 * fail-closed `SPECIALTY_DELETED` audit logging. Pre-checks professional links
 * (which have ON DELETE CASCADE) and catches PostgreSQL 23503 for appointments,
 * encounters, schedules, or clinical records, throwing `AdminResourceInUseError` (409).
 * Strictly `ADMIN`-only.
 */
export async function deleteSpecialty(
  actor: AuthActor,
  specialtyId: string,
  clientMeta: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<DeletedAdminResource> {
  try {
    assertAuthorized(actor, "clinic_config", "delete");
  } catch (error: unknown) {
    if (error instanceof AuthorizationError) {
      await recordAuditEvent(db, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "ACCESS_DENIED",
        resourceType: "clinic_config",
        resourceId: null,
        patientId: null,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: { reason: "Denied specialty deletion on clinic_config" },
      });
    }
    throw error;
  }

  const validSpecialtyId = SPECIALTY_ID_SCHEMA.parse(specialtyId);

  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select({
          id: specialties.id,
          code: specialties.code,
          namePt: specialties.namePt,
        })
        .from(specialties)
        .where(eq(specialties.id, validSpecialtyId))
        .limit(1);

      if (existing === undefined) {
        throw new SpecialtyNotFoundError(validSpecialtyId);
      }

      // Pre-check `professional_specialties` since its FK has ON DELETE CASCADE
      const linkedProfessional = await tx
        .select({ professionalId: professionalSpecialties.professionalId })
        .from(professionalSpecialties)
        .where(eq(professionalSpecialties.specialtyId, validSpecialtyId))
        .limit(1);

      if (linkedProfessional.length > 0) {
        throw new AdminResourceInUseError("specialty", validSpecialtyId);
      }

      const [deleted] = await tx
        .delete(specialties)
        .where(eq(specialties.id, validSpecialtyId))
        .returning({
          id: specialties.id,
          code: specialties.code,
          namePt: specialties.namePt,
        });

      if (deleted === undefined) {
        throw new SpecialtyNotFoundError(validSpecialtyId);
      }

      await recordAuditEvent(tx, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "SPECIALTY_DELETED",
        resourceType: "clinic_config",
        resourceId: deleted.id,
        patientId: null,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: {
          specialtyCode: deleted.code,
        },
      });

      return deleted;
    });
  } catch (error: unknown) {
    if (
      error instanceof SpecialtyNotFoundError ||
      error instanceof AdminResourceInUseError
    ) {
      throw error;
    }
    if (isPgForeignKeyViolation(error)) {
      throw new AdminResourceInUseError("specialty", validSpecialtyId);
    }
    throw error;
  }
}
