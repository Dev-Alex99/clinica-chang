import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { and, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppDatabase } from "@/db";
import * as schema from "@/db/schema";
import {
  auditLogs,
  professionals,
  professionalSpecialties,
  rooms,
  specialties,
  userRoles,
  users,
} from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import {
  AdminResourceInUseError,
  createRoom,
  createSpecialty,
  deleteRoom,
  deleteSpecialty,
  RoomAlreadyExistsError,
  SpecialtyAlreadyExistsError,
  updateRoom,
  updateSpecialty,
} from "./admin-service";
import {
  AdminUserInUseError,
  AdminUserValidationError,
  createAdminUser,
  deleteAdminUser,
} from "./users-service";

function readLocalEnvFile(): Record<string, string> {
  const envPath = resolve(process.cwd(), ".env");
  if (!existsSync(envPath)) {
    return {};
  }

  const parsed: Record<string, string> = {};
  const lines = readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line.length === 0 || line.startsWith("#")) {
      continue;
    }

    const eqIndex = line.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }

    const key = line.slice(0, eqIndex).trim();
    const value = line.slice(eqIndex + 1).trim();
    parsed[key] = value;
  }

  return parsed;
}

function resolveTestDatabaseUrl(): string {
  const fileEnv = readLocalEnvFile();
  const explicitTestUrl = process.env.DATABASE_URL_TEST ?? fileEnv.DATABASE_URL_TEST;
  if (explicitTestUrl !== undefined && explicitTestUrl.length > 0) {
    return explicitTestUrl;
  }

  const baseUrl = process.env.DATABASE_URL ?? fileEnv.DATABASE_URL;
  if (baseUrl === undefined || baseUrl.length === 0) {
    throw new Error(
      "Neither DATABASE_URL_TEST nor DATABASE_URL is configured for integration tests",
    );
  }

  const url = new URL(baseUrl);
  url.pathname = "/clinica_chang_test";
  return url.toString();
}

describe("Admin CRUD & Safe Delete integration tests", () => {
  let pool: Pool;
  let db: AppDatabase;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);

  let adminActor: AuthActor;
  let doctorActor: AuthActor;
  let secretaryActor: AuthActor;
  let doctorProfId: string;

  const createdRoomIds: string[] = [];
  const createdSpecialtyIds: string[] = [];
  const createdUserIds: string[] = [];

  const clientMeta: RequestClientMetadata = {
    ipAddress: "127.0.0.1",
    userAgent: "vitest-admin-crud",
  };

  beforeAll(async () => {
    pool = new Pool({
      connectionString: resolveTestDatabaseUrl(),
    });
    db = drizzle(pool, { schema });

    const adminUserId = generateUuidV7();
    const doctorUserId = generateUuidV7();
    doctorProfId = generateUuidV7();
    const secretaryUserId = generateUuidV7();

    const dummyHash =
      "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

    await db.insert(users).values([
      {
        id: adminUserId,
        email: `admin.crud.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Admin CRUD Teste",
      },
      {
        id: doctorUserId,
        email: `doc.crud.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Dr. CRUD Teste",
      },
      {
        id: secretaryUserId,
        email: `sec.crud.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Secretária CRUD Teste",
      },
    ]);

    createdUserIds.push(adminUserId, doctorUserId, secretaryUserId);

    await db.insert(userRoles).values([
      { id: generateUuidV7(), userId: adminUserId, role: "ADMIN" },
      { id: generateUuidV7(), userId: doctorUserId, role: "DOCTOR" },
      { id: generateUuidV7(), userId: secretaryUserId, role: "SECRETARY" },
    ]);

    await db.insert(professionals).values({
      id: doctorProfId,
      userId: doctorUserId,
      councilType: "CRM",
      councilNumber: `C${runSuffix.slice(0, 6)}`,
      councilUf: "BA",
      cboCode: "225125",
      signatureTitlePt: "Dr. CRUD Teste — CRM-BA",
    });

    adminActor = {
      userId: adminUserId,
      roles: ["ADMIN"],
      activeRole: "ADMIN",
      professionalId: null,
      councilType: null,
      councilNumber: null,
      councilActive: false,
      isActive: true,
    };

    doctorActor = {
      userId: doctorUserId,
      roles: ["DOCTOR"],
      activeRole: "DOCTOR",
      professionalId: doctorProfId,
      councilType: "CRM",
      councilNumber: `C${runSuffix.slice(0, 6)}`,
      councilActive: true,
      isActive: true,
    };

    secretaryActor = {
      userId: secretaryUserId,
      roles: ["SECRETARY"],
      activeRole: "SECRETARY",
      professionalId: null,
      councilType: null,
      councilNumber: null,
      councilActive: false,
      isActive: true,
    };
  });

  afterAll(async () => {
    try {
      // Unlink test professional's defaultRoomId & specialties before deleting rooms/specialties
      await db
        .update(professionals)
        .set({ defaultRoomId: null })
        .where(eq(professionals.id, doctorProfId));
      await db
        .delete(professionalSpecialties)
        .where(eq(professionalSpecialties.professionalId, doctorProfId));

      if (createdRoomIds.length > 0) {
        await db.delete(rooms).where(inArray(rooms.id, createdRoomIds));
      }
      if (createdSpecialtyIds.length > 0) {
        await db.delete(specialties).where(inArray(specialties.id, createdSpecialtyIds));
      }
    } finally {
      await pool.end();
    }
  });

  describe("Rooms CRUD & Safe Delete", () => {
    it("edits a room's name and description and writes ROOM_UPDATED audit log", async () => {
      const room = await createRoom(
        adminActor,
        { name: `Consultório Editável ${runSuffix}` },
        clientMeta,
        db,
      );
      createdRoomIds.push(room.id);

      const updated = await updateRoom(
        adminActor,
        room.id,
        {
          name: `Consultório Renomeado ${runSuffix}`,
          description: "Sala equipada para atendimento clínico geral",
          isActive: false,
        },
        clientMeta,
        db,
      );

      expect(updated.namePt).toBe(`Consultório Renomeado ${runSuffix}`);
      expect(updated.isActive).toBe(false);

      const auditRows = await db
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.action, "ROOM_UPDATED"),
            eq(auditLogs.resourceId, room.id),
          ),
        );
      expect(auditRows.length).toBe(1);
    });

    it("rejects duplicate room name on update with 409 RoomAlreadyExistsError", async () => {
      const roomA = await createRoom(
        adminActor,
        { name: `Sala Dup A ${runSuffix}` },
        clientMeta,
        db,
      );
      const roomB = await createRoom(
        adminActor,
        { name: `Sala Dup B ${runSuffix}` },
        clientMeta,
        db,
      );
      createdRoomIds.push(roomA.id, roomB.id);

      await expect(
        updateRoom(adminActor, roomB.id, { name: `Sala Dup A ${runSuffix}` }, clientMeta, db),
      ).rejects.toBeInstanceOf(RoomAlreadyExistsError);
    });

    it("deletes an unused room cleanly and writes ROOM_DELETED audit log", async () => {
      const room = await createRoom(
        adminActor,
        { name: `Sala Excluível ${runSuffix}` },
        clientMeta,
        db,
      );

      const deleted = await deleteRoom(adminActor, room.id, clientMeta, db);
      expect(deleted.id).toBe(room.id);

      const remaining = await db.select().from(rooms).where(eq(rooms.id, room.id));
      expect(remaining.length).toBe(0);

      const auditRows = await db
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.action, "ROOM_DELETED"),
            eq(auditLogs.resourceId, room.id),
          ),
        );
      expect(auditRows.length).toBe(1);
    });

    it("blocks deleting a room in use with 409 AdminResourceInUseError", async () => {
      const room = await createRoom(
        adminActor,
        { name: `Sala Em Uso ${runSuffix}` },
        clientMeta,
        db,
      );
      createdRoomIds.push(room.id);

      await db
        .update(professionals)
        .set({ defaultRoomId: room.id })
        .where(eq(professionals.id, doctorProfId));

      await expect(
        deleteRoom(adminActor, room.id, clientMeta, db),
      ).rejects.toSatisfy((error: unknown) => {
        if (!(error instanceof AdminResourceInUseError)) {
          return false;
        }
        expect(error.statusCode).toBe(409);
        expect(error.userMessagePtBr).toContain("Inativar");
        return true;
      });

      const stillExists = await db.select().from(rooms).where(eq(rooms.id, room.id));
      expect(stillExists.length).toBe(1);
    });
  });

  describe("Specialties CRUD & Safe Delete", () => {
    it("creates, edits, toggles active, and deletes an unused specialty", async () => {
      const created = await createSpecialty(
        adminActor,
        {
          name: `Cardiologia Teste ${runSuffix}`,
          defaultDurationMinutes: 40,
          requiresCouncilType: "CRM",
        },
        clientMeta,
        db,
      );

      expect(created.namePt).toBe(`Cardiologia Teste ${runSuffix}`);
      expect(created.defaultDurationMin).toBe(40);
      expect(created.recordDomain).toBe("MEDICAL");
      expect(created.isActive).toBe(true);

      // Duplicate name rejected with 409
      await expect(
        createSpecialty(
          adminActor,
          { name: `Cardiologia Teste ${runSuffix}` },
          clientMeta,
          db,
        ),
      ).rejects.toBeInstanceOf(SpecialtyAlreadyExistsError);

      // Edit name, duration, and toggle active
      const updated = await updateSpecialty(
        adminActor,
        created.id,
        {
          name: `Cardiologia Clínica ${runSuffix}`,
          defaultDurationMinutes: 45,
          isActive: false,
        },
        clientMeta,
        db,
      );

      expect(updated.namePt).toBe(`Cardiologia Clínica ${runSuffix}`);
      expect(updated.defaultDurationMin).toBe(45);
      expect(updated.isActive).toBe(false);

      const reactivated = await updateSpecialty(
        adminActor,
        created.id,
        { isActive: true },
        clientMeta,
        db,
      );
      expect(reactivated.isActive).toBe(true);

      // Delete unused specialty
      const deleted = await deleteSpecialty(adminActor, created.id, clientMeta, db);
      expect(deleted.id).toBe(created.id);

      const remaining = await db
        .select()
        .from(specialties)
        .where(eq(specialties.id, created.id));
      expect(remaining.length).toBe(0);

      const deleteAudits = await db
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.action, "SPECIALTY_DELETED"),
            eq(auditLogs.resourceId, created.id),
          ),
        );
      expect(deleteAudits.length).toBe(1);
    });

    it("blocks deleting a specialty linked to a professional with 409 AdminResourceInUseError", async () => {
      const spec = await createSpecialty(
        adminActor,
        {
          name: `Psicologia Em Uso ${runSuffix}`,
          requiresCouncilType: "CRP",
        },
        clientMeta,
        db,
      );
      createdSpecialtyIds.push(spec.id);
      expect(spec.recordDomain).toBe("PSYCHOLOGY");

      await db.insert(professionalSpecialties).values({
        professionalId: doctorProfId,
        specialtyId: spec.id,
        isPrimary: false,
      });

      await expect(
        deleteSpecialty(adminActor, spec.id, clientMeta, db),
      ).rejects.toSatisfy((error: unknown) => {
        if (!(error instanceof AdminResourceInUseError)) {
          return false;
        }
        expect(error.statusCode).toBe(409);
        expect(error.userMessagePtBr).toContain("Inativar");
        return true;
      });
    });
  });

  describe("Users Safe Delete & Authorization", () => {
    it("deletes a freshly created unused user cleanly and writes USER_DELETED audit log", async () => {
      const freshUser = await createAdminUser(
        adminActor,
        {
          identifier: `fresh.del.${runSuffix}`,
          fullName: "Usuário Sem Histórico",
          password: "TempPassword123!",
          roles: ["DOCTOR"],
          councilType: "CRM",
          councilNumber: `D${runSuffix.slice(0, 6)}`,
          councilUf: "BA",
        },
        clientMeta,
        db,
      );

      const deleted = await deleteAdminUser(adminActor, freshUser.id, clientMeta, db);
      expect(deleted.id).toBe(freshUser.id);

      const remaining = await db.select().from(users).where(eq(users.id, freshUser.id));
      expect(remaining.length).toBe(0);

      const auditRows = await db
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.action, "USER_DELETED"),
            eq(auditLogs.resourceId, freshUser.id),
          ),
        );
      expect(auditRows.length).toBe(1);
    });

    it("blocks deleting a user who has audit history with 409 AdminUserInUseError", async () => {
      const activeUser = await createAdminUser(
        adminActor,
        {
          identifier: `used.del.${runSuffix}`,
          fullName: "Usuário Com Histórico",
          password: "TempPassword123!",
          roles: ["SECRETARY"],
        },
        clientMeta,
        db,
      );
      createdUserIds.push(activeUser.id);

      // Simulate the user logging in / creating an audit log entry
      await recordAuditEvent(db, {
        actorId: activeUser.id,
        actorRole: "SECRETARY",
        action: "LOGIN_SUCCESS",
        resourceType: "sessions",
        resourceId: null,
        patientId: null,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: {},
      });

      await expect(
        deleteAdminUser(adminActor, activeUser.id, clientMeta, db),
      ).rejects.toSatisfy((error: unknown) => {
        if (!(error instanceof AdminUserInUseError)) {
          return false;
        }
        expect(error.statusCode).toBe(409);
        expect(error.userMessagePtBr).toContain("Desativar");
        return true;
      });
    });

    it("blocks self-deletion with 422 CANNOT_DELETE_SELF", async () => {
      await expect(
        deleteAdminUser(adminActor, adminActor.userId, clientMeta, db),
      ).rejects.toSatisfy((error: unknown) => {
        if (!(error instanceof AdminUserValidationError)) {
          return false;
        }
        expect(error.statusCode).toBe(422);
        expect(error.code).toBe("CANNOT_DELETE_SELF");
        return true;
      });
    });

    it("blocks non-admin roles with 403 AuthorizationError across all CRUD/delete operations", async () => {
      const dummyId = generateUuidV7();

      await expect(
        deleteAdminUser(doctorActor, dummyId, clientMeta, db),
      ).rejects.toBeInstanceOf(AuthorizationError);

      await expect(
        deleteAdminUser(secretaryActor, dummyId, clientMeta, db),
      ).rejects.toBeInstanceOf(AuthorizationError);

      await expect(
        createSpecialty(doctorActor, { name: "Não Autorizado" }, clientMeta, db),
      ).rejects.toBeInstanceOf(AuthorizationError);

      await expect(
        updateRoom(secretaryActor, dummyId, { name: "Não Autorizado" }, clientMeta, db),
      ).rejects.toBeInstanceOf(AuthorizationError);

      await expect(
        deleteRoom(doctorActor, dummyId, clientMeta, db),
      ).rejects.toBeInstanceOf(AuthorizationError);

      await expect(
        deleteSpecialty(secretaryActor, dummyId, clientMeta, db),
      ).rejects.toBeInstanceOf(AuthorizationError);
    });
  });
});
