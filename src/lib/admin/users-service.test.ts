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
  sessions,
  specialties,
  userRoles,
  users,
} from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { verifyPassword } from "@/lib/auth/password";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import { createSession } from "@/lib/auth/session";
import type { RequestClientMetadata } from "@/lib/auth/session";
import {
  AdminUserConflictError,
  AdminUserValidationError,
  createAdminUser,
  listAdminUsers,
  updateAdminUser,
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

describe("Admin users management service integration tests", () => {
  let pool: Pool;
  let db: AppDatabase;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);

  let adminActor: AuthActor;
  let doctorActor: AuthActor;
  let secretaryActor: AuthActor;
  let roomId: string;
  let specGeneralId: string;
  let specAllergyId: string;

  const createdUserIds: string[] = [];

  const clientMeta: RequestClientMetadata = {
    ipAddress: "127.0.0.1",
    userAgent: "vitest-admin-users-service",
  };

  beforeAll(async () => {
    pool = new Pool({
      connectionString: resolveTestDatabaseUrl(),
    });
    db = drizzle(pool, { schema });

    const adminUserId = generateUuidV7();
    const doctorUserId = generateUuidV7();
    const doctorProfId = generateUuidV7();
    const secretaryUserId = generateUuidV7();

    const dummyHash =
      "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

    await db.insert(users).values([
      {
        id: adminUserId,
        email: `admin.usr.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Admin Teste Usuários",
      },
      {
        id: doctorUserId,
        email: `doc.usr.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Dr. Teste Usuários",
      },
      {
        id: secretaryUserId,
        email: `sec.usr.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Secretária Teste Usuários",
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
      councilNumber: `U${runSuffix.slice(0, 6)}`,
      councilUf: "BA",
      cboCode: "225125",
      signatureTitlePt: "Dr. Teste Usuários — CRM-BA",
    });

    roomId = generateUuidV7();
    await db.insert(rooms).values({
      id: roomId,
      code: `USR-${runSuffix.slice(0, 6)}`,
      namePt: `Sala Teste Usuários ${runSuffix}`,
      roomType: "GENERAL",
    });

    specGeneralId = generateUuidV7();
    specAllergyId = generateUuidV7();
    await db.insert(specialties).values([
      {
        id: specGeneralId,
        code: `GEN_${runSuffix.slice(0, 8)}`,
        namePt: `Clínica Geral ${runSuffix}`,
        recordDomain: "MEDICAL",
      },
      {
        id: specAllergyId,
        code: `ALG_${runSuffix.slice(0, 8)}`,
        namePt: `Alergologia ${runSuffix}`,
        recordDomain: "MEDICAL",
      },
    ]);

    adminActor = {
      userId: adminUserId,
      roles: ["ADMIN"],
      isActive: true,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    };

    doctorActor = {
      userId: doctorUserId,
      roles: ["DOCTOR"],
      isActive: true,
      professionalId: doctorProfId,
      councilType: "CRM",
      councilNumber: `U${runSuffix.slice(0, 6)}`,
      councilActive: true,
    };

    secretaryActor = {
      userId: secretaryUserId,
      roles: ["SECRETARY"],
      isActive: true,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    };
  });

  afterAll(async () => {
    if (createdUserIds.length > 0) {
      await db.delete(sessions).where(inArray(sessions.userId, createdUserIds));
      const profRows = await db
        .select({ id: professionals.id })
        .from(professionals)
        .where(inArray(professionals.userId, createdUserIds));
      const profIds = profRows.map((row) => row.id);
      if (profIds.length > 0) {
        await db
          .delete(professionalSpecialties)
          .where(inArray(professionalSpecialties.professionalId, profIds));
        await db.delete(professionals).where(inArray(professionals.id, profIds));
      }
      await db.delete(userRoles).where(inArray(userRoles.userId, createdUserIds));
    }
    await db.delete(specialties).where(inArray(specialties.id, [specGeneralId, specAllergyId]));
    await db.delete(rooms).where(eq(rooms.id, roomId));
    await pool.end();
  });

  it("blocks non-admin actors (DOCTOR and SECRETARY) with 403 AuthorizationError", async () => {
    await expect(listAdminUsers(doctorActor, db)).rejects.toThrow(AuthorizationError);
    await expect(listAdminUsers(secretaryActor, db)).rejects.toThrow(AuthorizationError);

    await expect(
      createAdminUser(
        secretaryActor,
        {
          identifier: `blocked.${runSuffix}`,
          fullName: "Bloqueado",
          password: "Password123!",
          roles: ["SECRETARY"],
        },
        clientMeta,
        db,
      ),
    ).rejects.toThrow(AuthorizationError);

    await expect(
      updateAdminUser(
        doctorActor,
        secretaryActor.userId,
        { isActive: false },
        clientMeta,
        db,
      ),
    ).rejects.toThrow(AuthorizationError);
  });

  it("creates a secretary user normalizing username to @clinicachang.cloud and writes USER_CREATED audit log", async () => {
    const username = `recepcao.${runSuffix}`;
    const created = await createAdminUser(
      adminActor,
      {
        identifier: username,
        fullName: "Maria Recepção Teste",
        password: "SecretariaPassword!2026",
        roles: ["SECRETARY"],
      },
      clientMeta,
      db,
    );

    createdUserIds.push(created.id);

    expect(created.email).toBe(`${username.toLowerCase()}@clinicachang.cloud`);
    expect(created.fullName).toBe("Maria Recepção Teste");
    expect(created.isActive).toBe(true);
    expect(created.roles).toEqual(["SECRETARY"]);
    expect(created.professional).toBeNull();
    expect("passwordHash" in created).toBe(false);

    const [storedUser] = await db
      .select({ passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.id, created.id))
      .limit(1);

    expect(storedUser).toBeDefined();
    expect(
      await verifyPassword("SecretariaPassword!2026", storedUser?.passwordHash ?? ""),
    ).toBe(true);

    const [auditRow] = await db
      .select()
      .from(auditLogs)
      .where(
        and(eq(auditLogs.resourceId, created.id), eq(auditLogs.action, "USER_CREATED")),
      )
      .limit(1);

    expect(auditRow).toBeDefined();
    expect(auditRow?.actorId).toBe(adminActor.userId);
  });

  it("creates a doctor with CRM, default room, and multiple specialties in one transaction", async () => {
    const doctorEmail = `dra.nova.${runSuffix}@clinicachang.cloud`;
    const councilNum = `D${runSuffix.slice(0, 6)}`;

    const created = await createAdminUser(
      adminActor,
      {
        identifier: doctorEmail,
        fullName: "Dra. Ana Alergia",
        password: "DoctorPassword!2026",
        roles: ["DOCTOR"],
        councilType: "CRM",
        councilNumber: councilNum,
        councilUf: "ba",
        rqe: "54321",
        defaultRoomId: roomId,
        specialtyIds: [specGeneralId, specAllergyId],
      },
      clientMeta,
      db,
    );

    createdUserIds.push(created.id);

    expect(created.email).toBe(doctorEmail.toLowerCase());
    expect(created.roles).toEqual(["DOCTOR"]);
    expect(created.professional).not.toBeNull();
    expect(created.professional?.councilType).toBe("CRM");
    expect(created.professional?.councilNumber).toBe(councilNum);
    expect(created.professional?.councilUf).toBe("BA");
    expect(created.professional?.rqe).toBe("54321");
    expect(created.professional?.defaultRoomId).toBe(roomId);
    expect(created.professional?.specialtyIds).toHaveLength(2);
    expect(created.professional?.specialtyIds).toContain(specGeneralId);
    expect(created.professional?.specialtyIds).toContain(specAllergyId);

    const listed = await listAdminUsers(adminActor, db);
    const found = listed.find((item) => item.id === created.id);
    expect(found).toBeDefined();
    expect(found?.professional?.councilNumber).toBe(councilNum);
    expect("passwordHash" in (found ?? {})).toBe(false);
  });

  it("rejects duplicate email and duplicate council registration with 409 AdminUserConflictError", async () => {
    const duplicateUsername = `recepcao.${runSuffix}`;

    await expect(
      createAdminUser(
        adminActor,
        {
          identifier: duplicateUsername,
          fullName: "Duplicada",
          password: "AnotherPassword123!",
          roles: ["SECRETARY"],
        },
        clientMeta,
        db,
      ),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof AdminUserConflictError && err.statusCode === 409,
    );

    await expect(
      createAdminUser(
        adminActor,
        {
          identifier: `dup.crm.${runSuffix}`,
          fullName: "Dr. Duplicado CRM",
          password: "AnotherPassword123!",
          roles: ["DOCTOR"],
          councilType: "CRM",
          councilNumber: `D${runSuffix.slice(0, 6)}`,
          councilUf: "BA",
        },
        clientMeta,
        db,
      ),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof AdminUserConflictError &&
        err.statusCode === 409 &&
        err.code === "COUNCIL_ALREADY_EXISTS",
    );
  });

  it("resets password, revokes active sessions, and writes USER_PASSWORD_RESET audit log", async () => {
    const target = await createAdminUser(
      adminActor,
      {
        identifier: `reset.${runSuffix}`,
        fullName: "Usuário Reset Senha",
        password: "OldPassword!2026",
        roles: ["SECRETARY"],
      },
      clientMeta,
      db,
    );
    createdUserIds.push(target.id);

    const activeSession = await createSession(target.id, "127.0.0.1", "vitest", db);

    const updated = await updateAdminUser(
      adminActor,
      target.id,
      { newPassword: "NewStrongPassword!2026" },
      clientMeta,
      db,
    );

    expect(updated.isActive).toBe(true);

    const [storedUser] = await db
      .select({ passwordHash: users.passwordHash })
      .from(users)
      .where(eq(users.id, target.id))
      .limit(1);

    expect(
      await verifyPassword("NewStrongPassword!2026", storedUser?.passwordHash ?? ""),
    ).toBe(true);
    expect(
      await verifyPassword("OldPassword!2026", storedUser?.passwordHash ?? ""),
    ).toBe(false);

    const [sessionRow] = await db
      .select({ revokedAt: sessions.revokedAt })
      .from(sessions)
      .where(eq(sessions.id, activeSession.sessionId))
      .limit(1);

    expect(sessionRow?.revokedAt).not.toBeNull();

    const [auditRow] = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, target.id),
          eq(auditLogs.action, "USER_PASSWORD_RESET"),
        ),
      )
      .limit(1);

    expect(auditRow).toBeDefined();
  });

  it("deactivates a user, revokes active sessions, and blocks admin self-deactivation with 422", async () => {
    await expect(
      updateAdminUser(
        adminActor,
        adminActor.userId,
        { isActive: false },
        clientMeta,
        db,
      ),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof AdminUserValidationError &&
        err.statusCode === 422 &&
        err.code === "CANNOT_DEACTIVATE_SELF",
    );

    const target = await createAdminUser(
      adminActor,
      {
        identifier: `deact.${runSuffix}`,
        fullName: "Usuário Desativação",
        password: "ActivePassword!2026",
        roles: ["SECRETARY"],
      },
      clientMeta,
      db,
    );
    createdUserIds.push(target.id);

    const activeSession = await createSession(target.id, "127.0.0.1", "vitest", db);

    const deactivated = await updateAdminUser(
      adminActor,
      target.id,
      { isActive: false },
      clientMeta,
      db,
    );

    expect(deactivated.isActive).toBe(false);

    const [sessionRow] = await db
      .select({ revokedAt: sessions.revokedAt })
      .from(sessions)
      .where(eq(sessions.id, activeSession.sessionId))
      .limit(1);

    expect(sessionRow?.revokedAt).not.toBeNull();

    const [auditRow] = await db
      .select()
      .from(auditLogs)
      .where(
        and(eq(auditLogs.resourceId, target.id), eq(auditLogs.action, "USER_UPDATED")),
      )
      .limit(1);

    expect(auditRow).toBeDefined();
  });

  it("updates a doctor's fullName, CRM/RQE, signatureTitle, defaultRoomId, and specialties atomically with USER_UPDATED audit log", async () => {
    const initialCouncil = `E${runSuffix.slice(0, 6)}`;
    const updatedCouncil = `F${runSuffix.slice(0, 6)}`;

    const target = await createAdminUser(
      adminActor,
      {
        identifier: `edit.doc.${runSuffix}`,
        fullName: "Dr. Nome Antigo",
        password: "DoctorPassword!2026",
        roles: ["DOCTOR"],
        councilType: "CRM",
        councilNumber: initialCouncil,
        councilUf: "BA",
        rqe: "11111",
        specialtyIds: [specGeneralId],
      },
      clientMeta,
      db,
    );
    createdUserIds.push(target.id);

    const updated = await updateAdminUser(
      adminActor,
      target.id,
      {
        fullName: "Dr. Nome Atualizado",
        roles: ["DOCTOR", "ADMIN"],
        councilType: "CRM",
        councilNumber: updatedCouncil,
        councilUf: "sp",
        rqe: "99887",
        signatureTitle: "Dr. Nome Atualizado — CRM-SP | Alergologia",
        defaultRoomId: roomId,
        specialtyIds: [specAllergyId, specGeneralId],
      },
      clientMeta,
      db,
    );

    expect(updated.fullName).toBe("Dr. Nome Atualizado");
    expect(updated.roles).toHaveLength(2);
    expect(updated.roles).toContain("ADMIN");
    expect(updated.roles).toContain("DOCTOR");
    expect(updated.professional).not.toBeNull();
    expect(updated.professional?.councilType).toBe("CRM");
    expect(updated.professional?.councilNumber).toBe(updatedCouncil);
    expect(updated.professional?.councilUf).toBe("SP");
    expect(updated.professional?.rqe).toBe("99887");
    expect(updated.professional?.signatureTitle).toBe(
      "Dr. Nome Atualizado — CRM-SP | Alergologia",
    );
    expect(updated.professional?.defaultRoomId).toBe(roomId);
    expect(updated.professional?.specialtyIds).toHaveLength(2);
    expect(updated.professional?.specialtyIds).toContain(specAllergyId);
    expect(updated.professional?.specialtyIds).toContain(specGeneralId);

    const clearedRqe = await updateAdminUser(
      adminActor,
      target.id,
      {
        rqe: null,
        defaultRoomId: null,
        specialtyIds: [specAllergyId],
      },
      clientMeta,
      db,
    );

    expect(clearedRqe.professional?.rqe).toBeNull();
    expect(clearedRqe.professional?.defaultRoomId).toBeNull();
    expect(clearedRqe.professional?.specialtyIds).toEqual([specAllergyId]);

    const [auditRow] = await db
      .select()
      .from(auditLogs)
      .where(
        and(eq(auditLogs.resourceId, target.id), eq(auditLogs.action, "USER_UPDATED")),
      )
      .limit(1);

    expect(auditRow).toBeDefined();
    expect(auditRow?.actorId).toBe(adminActor.userId);
  });

  it("creates a professional profile when adding DOCTOR role to an existing non-professional user and blocks removing own ADMIN role", async () => {
    await expect(
      updateAdminUser(
        adminActor,
        adminActor.userId,
        { roles: ["SECRETARY"] },
        clientMeta,
        db,
      ),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof AdminUserValidationError &&
        err.statusCode === 422 &&
        err.code === "CANNOT_REMOVE_OWN_ADMIN_ROLE",
    );

    const target = await createAdminUser(
      adminActor,
      {
        identifier: `promote.${runSuffix}`,
        fullName: "Secretária Promovida",
        password: "SecretariaPassword!2026",
        roles: ["SECRETARY"],
      },
      clientMeta,
      db,
    );
    createdUserIds.push(target.id);

    await expect(
      updateAdminUser(
        adminActor,
        target.id,
        { roles: ["DOCTOR"] },
        clientMeta,
        db,
      ),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof AdminUserValidationError &&
        err.statusCode === 422 &&
        err.code === "COUNCIL_NUMBER_REQUIRED",
    );

    const promotedCouncil = `P${runSuffix.slice(0, 6)}`;
    const promoted = await updateAdminUser(
      adminActor,
      target.id,
      {
        fullName: "Dra. Promovida",
        roles: ["DOCTOR"],
        councilType: "CRM",
        councilNumber: promotedCouncil,
        councilUf: "BA",
        specialtyIds: [specGeneralId],
      },
      clientMeta,
      db,
    );

    expect(promoted.fullName).toBe("Dra. Promovida");
    expect(promoted.roles).toEqual(["DOCTOR"]);
    expect(promoted.professional).not.toBeNull();
    expect(promoted.professional?.councilNumber).toBe(promotedCouncil);
    expect(promoted.professional?.specialtyIds).toEqual([specGeneralId]);
  });
});
