import { and, eq, ilike, ne, or } from "drizzle-orm";
import { lockClinicCatalog } from "@/db/row-locks";
import type { SQL } from "drizzle-orm";
import { z } from "zod";
import { rooms } from "@/db/schema";
import type { Room } from "@/db/schema";
import { ROOM_TYPES } from "@/db/schema/enums";
import type { TenantScope } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import {
  AdminResourceInUseError,
  authorizeClinicConfigChange,
  isPgForeignKeyViolation,
  isPgUniqueViolation,
  resolveActorRole,
  RoomAlreadyExistsError,
  RoomNotFoundError,
} from "./clinic-catalog-errors";
import type { DeletedAdminResource } from "./clinic-catalog-errors";

export { RoomAlreadyExistsError, RoomNotFoundError } from "./clinic-catalog-errors";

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

function generateRoomCode(name: string, explicitCode?: string): string {
  if (explicitCode !== undefined && explicitCode.trim().length > 0) {
    return explicitCode.trim().toUpperCase().slice(0, 20);
  }
  const normalized = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  const prefix = normalized.length > 0 ? normalized.slice(0, 14) : "SALA";
  const suffix = generateUuidV7().replace(/-/g, "").slice(-5).toUpperCase();
  return `${prefix}-${suffix}`.slice(0, 20);
}

/**
 * Activates or deactivates one of the clinic's rooms with fail-closed audit logging.
 * Strictly `ADMIN`-only (`clinic_config:update`). A room of another clinic is not found.
 */
export async function toggleRoomActive(
  scope: TenantScope,
  actor: AuthActor,
  roomId: string,
  isActive: boolean,
  clientMeta: RequestClientMetadata,
): Promise<Room> {
  await authorizeClinicConfigChange(
    scope,
    actor,
    "update",
    clientMeta,
    "Denied room toggle on clinic_config",
  );
  const parsed = toggleRoomActiveSchema.parse({ roomId, isActive });

  return scope.run(async (tx) => {
    const [updated] = await tx
      .update(rooms)
      .set({ isActive: parsed.isActive, updatedAt: new Date() })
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
      metadata: { roomCode: updated.code, isActive: updated.isActive },
    });

    return updated;
  });
}

/**
 * Creates a room in the clinic. Name and code are unique within the clinic (409), not across
 * clinics. Fail-closed `ROOM_CREATED` audit. Strictly `ADMIN`-only.
 */
export async function createRoom(
  scope: TenantScope,
  actor: AuthActor,
  input: CreateRoomInput,
  clientMeta: RequestClientMetadata,
): Promise<Room> {
  await authorizeClinicConfigChange(
    scope,
    actor,
    "update",
    clientMeta,
    "Denied room creation on clinic_config",
  );
  const parsed = createRoomSchema.parse(input);
  const roomCode = generateRoomCode(parsed.name, parsed.code);

  try {
    return await scope.run(async (tx) => {
      await lockClinicCatalog(tx, "rooms");
      const existing = await tx
        .select({ id: rooms.id })
        .from(rooms)
        .where(or(ilike(rooms.namePt, parsed.name), eq(rooms.code, roomCode)))
        .limit(1);

      if (existing.length > 0) {
        throw new RoomAlreadyExistsError(parsed.name);
      }

      const [created] = await tx
        .insert(rooms)
        .values({
          id: generateUuidV7(),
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
          hasDescription: parsed.description !== undefined && parsed.description.trim().length > 0,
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

/**
 * Updates one of the clinic's rooms (`name`, `code`, `roomType`, `isActive`) with duplicate
 * protection within the clinic (409) and fail-closed `ROOM_UPDATED` audit. Strictly `ADMIN`-only.
 */
export async function updateRoom(
  scope: TenantScope,
  actor: AuthActor,
  roomId: string,
  input: UpdateRoomInput,
  clientMeta: RequestClientMetadata,
): Promise<Room> {
  await authorizeClinicConfigChange(
    scope,
    actor,
    "update",
    clientMeta,
    "Denied room update on clinic_config",
  );
  const validRoomId = ROOM_ID_SCHEMA.parse(roomId);
  const parsed = updateRoomSchema.parse(input);
  const normalizedCode =
    parsed.code !== undefined ? parsed.code.trim().toUpperCase().slice(0, 20) : undefined;

  try {
    return await scope.run(async (tx) => {
      await lockClinicCatalog(tx, "rooms");
      const [existing] = await tx.select().from(rooms).where(eq(rooms.id, validRoomId)).limit(1);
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
      } = { updatedAt: new Date() };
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
          hasDescription: parsed.description !== undefined && parsed.description.trim().length > 0,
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
 * Deletes an unused room of the clinic with fail-closed `ROOM_DELETED` audit. A room referenced
 * by appointments, encounters, schedules or professionals raises `AdminResourceInUseError` (409).
 * Strictly `ADMIN`-only.
 */
export async function deleteRoom(
  scope: TenantScope,
  actor: AuthActor,
  roomId: string,
  clientMeta: RequestClientMetadata,
): Promise<DeletedAdminResource> {
  await authorizeClinicConfigChange(
    scope,
    actor,
    "delete",
    clientMeta,
    "Denied room deletion on clinic_config",
  );
  const validRoomId = ROOM_ID_SCHEMA.parse(roomId);

  try {
    return await scope.run(async (tx) => {
      const [deleted] = await tx
        .delete(rooms)
        .where(eq(rooms.id, validRoomId))
        .returning({ id: rooms.id, code: rooms.code, namePt: rooms.namePt });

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
        metadata: { roomCode: deleted.code },
      });

      return deleted;
    });
  } catch (error: unknown) {
    if (error instanceof RoomNotFoundError) {
      throw error;
    }
    if (isPgForeignKeyViolation(error)) {
      throw new AdminResourceInUseError("room", validRoomId);
    }
    throw error;
  }
}
