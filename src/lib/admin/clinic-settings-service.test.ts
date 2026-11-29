import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { and, desc, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppDatabase } from "@/db";
import * as schema from "@/db/schema";
import { auditLogs, clinicSettings, userRoles, users } from "@/db/schema";
import type { ClinicSettings } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { getClinicProfile } from "@/lib/env";
import {
  CLINIC_SETTINGS_DEFAULT_ID,
  getClinicSettings,
  updateClinicSettings,
} from "./clinic-settings-service";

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

describe("Clinic settings service integration tests", () => {
  let pool: Pool;
  let db: AppDatabase;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);

  let adminActor: AuthActor;
  let secretaryActor: AuthActor;
  let doctorActor: AuthActor;
  let previousSettings: ClinicSettings | null = null;
  const createdUserIds: string[] = [];

  const clientMeta: RequestClientMetadata = {
    ipAddress: "127.0.0.1",
    userAgent: "vitest-clinic-settings-service",
  };

  beforeAll(async () => {
    pool = new Pool({
      connectionString: resolveTestDatabaseUrl(),
    });
    db = drizzle(pool, { schema });

    const [existingRow] = await db
      .select()
      .from(clinicSettings)
      .where(eq(clinicSettings.id, CLINIC_SETTINGS_DEFAULT_ID))
      .limit(1);

    previousSettings = existingRow ?? null;

    await db
      .delete(clinicSettings)
      .where(eq(clinicSettings.id, CLINIC_SETTINGS_DEFAULT_ID));

    const adminUserId = generateUuidV7();
    const secretaryUserId = generateUuidV7();
    const doctorUserId = generateUuidV7();
    const dummyHash =
      "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

    await db.insert(users).values([
      {
        id: adminUserId,
        email: `admin.cfg.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Admin Config Teste",
      },
      {
        id: secretaryUserId,
        email: `sec.cfg.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Secretária Config Teste",
      },
      {
        id: doctorUserId,
        email: `doc.cfg.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Médico Config Teste",
      },
    ]);

    createdUserIds.push(adminUserId, secretaryUserId, doctorUserId);

    await db.insert(userRoles).values([
      { id: generateUuidV7(), userId: adminUserId, role: "ADMIN" },
      { id: generateUuidV7(), userId: secretaryUserId, role: "SECRETARY" },
      { id: generateUuidV7(), userId: doctorUserId, role: "DOCTOR" },
    ]);

    adminActor = {
      userId: adminUserId,
      roles: ["ADMIN"],
      isActive: true,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    };

    secretaryActor = {
      userId: secretaryUserId,
      roles: ["SECRETARY"],
      isActive: true,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    };

    doctorActor = {
      userId: doctorUserId,
      roles: ["DOCTOR"],
      isActive: true,
      professionalId: null,
      councilType: "CRM",
      councilNumber: `C${runSuffix.slice(0, 6)}`,
      councilActive: true,
    };
  });

  afterAll(async () => {
    await db
      .delete(clinicSettings)
      .where(eq(clinicSettings.id, CLINIC_SETTINGS_DEFAULT_ID));

    if (previousSettings !== null) {
      await db.insert(clinicSettings).values(previousSettings);
    }

    if (createdUserIds.length > 0) {
      await db.delete(userRoles).where(inArray(userRoles.userId, createdUserIds));
    }

    await pool.end();
  });

  it("returns env defaults for ADMIN and SECRETARY when clinic_settings row does not exist, and blocks DOCTOR", async () => {
    const envDefaults = getClinicProfile();

    const adminSettings = await getClinicSettings(adminActor, db);
    expect(adminSettings.id).toBe("default");
    expect(adminSettings.clinicName).toBe(envDefaults.name);
    expect(adminSettings.address).toBe(envDefaults.address);
    expect(adminSettings.city).toBe(envDefaults.city);
    expect(adminSettings.source).toBe("env_default");
    expect(adminSettings.updatedAt).toBeNull();

    const secretarySettings = await getClinicSettings(secretaryActor, db);
    expect(secretarySettings.clinicName).toBe(envDefaults.name);
    expect(secretarySettings.source).toBe("env_default");

    await expect(getClinicSettings(doctorActor, db)).rejects.toSatisfy(
      (err: unknown) => err instanceof AuthorizationError && err.statusCode === 403,
    );
  });

  it("blocks non-admin actors (SECRETARY and DOCTOR) from updating settings with 403 and logs ACCESS_DENIED", async () => {
    const payload = {
      clinicName: "Clínica Bloqueada",
      address: "Rua Bloqueada, 123 - Centro",
      city: "Pau Brasil/BA",
    };

    await expect(
      updateClinicSettings(secretaryActor, payload, clientMeta, db),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof AuthorizationError && err.statusCode === 403,
    );

    await expect(
      updateClinicSettings(doctorActor, payload, clientMeta, db),
    ).rejects.toSatisfy(
      (err: unknown) => err instanceof AuthorizationError && err.statusCode === 403,
    );

    const [deniedAudit] = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.actorId, secretaryActor.userId),
          eq(auditLogs.action, "ACCESS_DENIED"),
          eq(auditLogs.resourceType, "clinic_settings"),
        ),
      )
      .orderBy(desc(auditLogs.createdAt))
      .limit(1);

    expect(deniedAudit).toBeDefined();
  });

  it("upserts clinic_settings row 'default' as ADMIN, updates on subsequent call, and writes CLINIC_SETTINGS_UPDATED audit log", async () => {
    const created = await updateClinicSettings(
      adminActor,
      {
        clinicName: "Clínica Chang Especialidades",
        address: "Rua Roque Reinaldo, 11 - Centro - Pau Brasil/BA",
        city: "Pau Brasil/BA",
        phone: "(73) 99999-1234",
        email: "contato@clinicachang.cloud",
        cnpj: "51.534.778/0001-11",
        cnes: "1234567",
      },
      clientMeta,
      db,
    );

    expect(created.id).toBe("default");
    expect(created.clinicName).toBe("Clínica Chang Especialidades");
    expect(created.phone).toBe("(73) 99999-1234");
    expect(created.email).toBe("contato@clinicachang.cloud");
    expect(created.cnes).toBe("1234567");
    expect(created.updatedByUserId).toBe(adminActor.userId);
    expect(created.source).toBe("database");

    const updated = await updateClinicSettings(
      adminActor,
      {
        clinicName: "Clínica Chang — Unidade Central",
        address: "Rua Nova, 45 - Centro - Pau Brasil/BA",
        city: "Pau Brasil/BA",
        phone: "",
        email: null,
        cnpj: "51.534.778/0001-11",
        cnes: null,
      },
      clientMeta,
      db,
    );

    expect(updated.clinicName).toBe("Clínica Chang — Unidade Central");
    expect(updated.phone).toBeNull();
    expect(updated.email).toBeNull();
    expect(updated.cnes).toBeNull();

    const fetchedBySecretary = await getClinicSettings(secretaryActor, db);
    expect(fetchedBySecretary.clinicName).toBe("Clínica Chang — Unidade Central");
    expect(fetchedBySecretary.address).toBe("Rua Nova, 45 - Centro - Pau Brasil/BA");
    expect(fetchedBySecretary.phone).toBeNull();
    expect(fetchedBySecretary.source).toBe("database");

    const [auditRow] = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.actorId, adminActor.userId),
          eq(auditLogs.action, "CLINIC_SETTINGS_UPDATED"),
          eq(auditLogs.resourceType, "clinic_settings"),
        ),
      )
      .orderBy(desc(auditLogs.createdAt))
      .limit(1);

    expect(auditRow).toBeDefined();
  });
});
