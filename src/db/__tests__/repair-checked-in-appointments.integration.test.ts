import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { and, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { AppDatabase } from "@/db";
import * as schema from "@/db/schema";
import {
  appointments,
  auditLogs,
  encounters,
  patients,
  professionals,
  rooms,
  specialties,
  users,
} from "@/db/schema";
import type { AppointmentStatus, EncounterStatus } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { LEGACY_CLINIC_ID } from "@/db/clinic-id";
import { clinicSessionOptions } from "@/test/test-clinic";

const REPAIR_MIGRATION = resolve(process.cwd(), "drizzle/0012_repair_checked_in_appointments.sql");

const DUMMY_HASH =
  "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

describe("0012 repair of appointments stuck in CHECKED_IN (clinica_chang_test)", () => {
  let pool: Pool;
  let db: AppDatabase;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);
  const userId = generateUuidV7();
  const professionalId = generateUuidV7();
  const specialtyId = generateUuidV7();
  const roomId = generateUuidV7();
  const patientId = generateUuidV7();

  /** Appointment id per status of its (legacy) encounter. */
  const appointmentByEncounterStatus = new Map<EncounterStatus, string>();

  async function runRepairMigration(): Promise<void> {
    const statements = readFileSync(REPAIR_MIGRATION, "utf8")
      .split("--> statement-breakpoint")
      .map((statement) => statement.trim())
      .filter((statement) => statement.length > 0);
    for (const statement of statements) {
      await pool.query(statement);
    }
  }

  async function snapshot(): Promise<
    ReadonlyMap<string, { readonly status: AppointmentStatus; readonly version: number }>
  > {
    const rows = await db
      .select({ id: appointments.id, status: appointments.status, version: appointments.version })
      .from(appointments)
      .where(inArray(appointments.id, [...appointmentByEncounterStatus.values()]));
    return new Map(rows.map((row) => [row.id, { status: row.status, version: row.version }]));
  }

  function appointmentFor(status: EncounterStatus): string {
    const id = appointmentByEncounterStatus.get(status);
    if (id === undefined) {
      throw new Error(`No fixture for encounter status ${status}`);
    }
    return id;
  }

  beforeAll(async () => {
    pool = new Pool({
      connectionString: inject("testDatabaseUrl"),
      options: clinicSessionOptions(LEGACY_CLINIC_ID),
    });
    db = drizzle(pool, { schema });

    await db.insert(users).values({
      id: userId,
      email: `repair.${runSuffix}@clinicachang.local`,
      passwordHash: DUMMY_HASH,
      fullName: "Dr. Reparo",
    });
    await db.insert(rooms).values({
      id: roomId,
      code: `RP-${runSuffix.slice(0, 6)}`,
      namePt: `Consultório Reparo ${runSuffix}`,
      roomType: "GENERAL",
    });
    await db.insert(specialties).values({
      id: specialtyId,
      code: `RP_${runSuffix}`,
      namePt: `Clínica Geral Reparo ${runSuffix}`,
      recordDomain: "MEDICAL",
      payloadSchemaKey: "general_medicine_v1",
      defaultDurationMin: 30,
    });
    await db.insert(professionals).values({
      id: professionalId,
      userId,
      councilType: "CRM",
      councilNumber: `RP${runSuffix.slice(0, 8)}`,
      councilUf: "BA",
      cboCode: "225125",
      defaultRoomId: roomId,
      signatureTitlePt: `Dr. Reparo — CRM-BA RP${runSuffix.slice(0, 8)}`,
    });
    await db.insert(patients).values({
      id: patientId,
      fullName: `Paciente Reparo ${runSuffix}`,
      birthDate: "1960-01-20",
      biologicalSex: "FEMALE",
      phone: "71944443333",
      createdBy: userId,
    });

    // Legacy data: the encounter ended but its appointment stayed CHECKED_IN.
    const encounterStatuses: readonly EncounterStatus[] = [
      "FINISHED",
      "CANCELLED",
      "NO_SHOW",
      "IN_PROGRESS",
    ];
    const dayStart = new Date("2026-11-02T12:00:00-03:00").getTime();
    for (const [index, encounterStatus] of encounterStatuses.entries()) {
      const appointmentId = generateUuidV7();
      const start = new Date(dayStart + index * 60 * 60 * 1000);
      await db.insert(appointments).values({
        id: appointmentId,
        patientId,
        professionalId,
        specialtyId,
        roomId,
        scheduledStart: start,
        scheduledEnd: new Date(start.getTime() + 30 * 60 * 1000),
        appointmentType: "FOLLOW_UP",
        status: "CHECKED_IN",
        createdBy: userId,
      });
      await db.insert(encounters).values({
        id: generateUuidV7(),
        appointmentId,
        patientId,
        professionalId,
        specialtyId,
        roomId,
        queueNumber: `RP${index}${runSuffix.slice(0, 4)}`,
        status: encounterStatus,
        checkedInBy: userId,
      });
      appointmentByEncounterStatus.set(encounterStatus, appointmentId);
    }
  });

  afterAll(async () => {
    await pool.end();
  });

  it("closes each stuck appointment like its encounter, leaves open encounters alone and is idempotent", async () => {
    await runRepairMigration();
    const afterFirstRun = await snapshot();

    expect(afterFirstRun.get(appointmentFor("FINISHED"))?.status).toBe("COMPLETED");
    expect(afterFirstRun.get(appointmentFor("CANCELLED"))?.status).toBe("CANCELLED");
    expect(afterFirstRun.get(appointmentFor("NO_SHOW"))?.status).toBe("NO_SHOW");
    expect(afterFirstRun.get(appointmentFor("IN_PROGRESS"))?.status).toBe("CHECKED_IN");

    const repairAudit = await db
      .select({ resourceId: auditLogs.resourceId, metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.action, "APPOINTMENT_STATUS_CHANGE"),
          inArray(auditLogs.resourceId, [...appointmentByEncounterStatus.values()]),
        ),
      );
    expect(repairAudit).toHaveLength(3);
    expect(
      repairAudit.find((entry) => entry.resourceId === appointmentFor("NO_SHOW"))?.metadata,
    ).toMatchObject({
      source: "ENCOUNTER_SYNC",
      previousStatus: "CHECKED_IN",
      nextStatus: "NO_SHOW",
    });

    await runRepairMigration();
    expect(await snapshot()).toEqual(afterFirstRun);
    const auditAfterSecondRun = await db
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.action, "APPOINTMENT_STATUS_CHANGE"),
          inArray(auditLogs.resourceId, [...appointmentByEncounterStatus.values()]),
        ),
      );
    expect(auditAfterSecondRun).toHaveLength(3);
  });
});
