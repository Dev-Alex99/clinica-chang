import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { and, eq, inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import type { AppDatabase } from "@/db";
import * as schema from "@/db/schema";
import {
  appointments,
  auditLogs,
  patients,
  professionals,
  professionalSchedules,
  professionalSpecialties,
  rooms,
  specialties,
  users,
} from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { createAppointment, updateAppointment } from "@/lib/appointments/appointment-service";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import {
  deleteProfessionalScheduleBlock,
  getDaySlotsGrid,
  getWeekOccupancy,
  listProfessionalSchedules,
  saveProfessionalSchedules,
  ScheduleBlockNotFoundError,
} from "@/lib/schedules/schedule-service";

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

describe("Professional Schedules & Smart Slot Grid Service (Integration)", () => {
  let pool: Pool;
  let db: AppDatabase;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-12);
  const createdAppointmentIds: string[] = [];

  let secretaryUserId: string;
  let adminUserId: string;
  let configuredDocUserId: string;
  let unconfiguredDocUserId: string;
  let psychUserId: string;

  let configuredProfId: string;
  let unconfiguredProfId: string;
  let psychProfId: string;

  let specialtyId: string;
  let room1Id: string;
  let room2Id: string;
  let patientId: string;

  let secretaryActor: AuthActor;
  let adminActor: AuthActor;
  let configuredDocActor: AuthActor;
  let psychActor: AuthActor;
  let inactiveActor: AuthActor;

  const clientMeta = {
    ipAddress: "127.0.0.1",
    userAgent: "vitest-schedule-suite/1.0",
  } as const;

  // Week of 2027-04-05 (Monday) to 2027-04-10 (Saturday)
  const MONDAY_DATE = "2027-04-05"; // dayOfWeek = 1
  const TUESDAY_DATE = "2027-04-06"; // dayOfWeek = 2
  const WEDNESDAY_DATE = "2027-04-07"; // dayOfWeek = 3

  beforeAll(async () => {
    pool = new Pool({
      connectionString: resolveTestDatabaseUrl(),
    });
    db = drizzle(pool, { schema });

    secretaryUserId = generateUuidV7();
    adminUserId = generateUuidV7();
    configuredDocUserId = generateUuidV7();
    unconfiguredDocUserId = generateUuidV7();
    psychUserId = generateUuidV7();

    configuredProfId = generateUuidV7();
    unconfiguredProfId = generateUuidV7();
    psychProfId = generateUuidV7();

    specialtyId = generateUuidV7();
    room1Id = generateUuidV7();
    room2Id = generateUuidV7();
    patientId = generateUuidV7();

    await db.insert(users).values([
      {
        id: secretaryUserId,
        email: `sec-sched-${runSuffix}@clinicachang.local`,
        passwordHash: "scrypt$test$hash",
        fullName: `Secretária Grade ${runSuffix}`,
        isActive: true,
      },
      {
        id: adminUserId,
        email: `adm-sched-${runSuffix}@clinicachang.local`,
        passwordHash: "scrypt$test$hash",
        fullName: `Admin Grade ${runSuffix}`,
        isActive: true,
      },
      {
        id: configuredDocUserId,
        email: `doc-cfg-${runSuffix}@clinicachang.local`,
        passwordHash: "scrypt$test$hash",
        fullName: `Dra. Camila Grade ${runSuffix}`,
        isActive: true,
      },
      {
        id: unconfiguredDocUserId,
        email: `doc-uncfg-${runSuffix}@clinicachang.local`,
        passwordHash: "scrypt$test$hash",
        fullName: `Dr. Rafael Padrão ${runSuffix}`,
        isActive: true,
      },
      {
        id: psychUserId,
        email: `psy-sched-${runSuffix}@clinicachang.local`,
        passwordHash: "scrypt$test$hash",
        fullName: `Psi. Luana Grade ${runSuffix}`,
        isActive: true,
      },
    ]);

    await db.insert(specialties).values({
      id: specialtyId,
      code: `SCHED_SPEC_${runSuffix}`,
      namePt: `Alergologia Grade ${runSuffix}`,
      recordDomain: "MEDICAL",
      defaultDurationMin: 30,
      isActive: true,
    });

    await db.insert(rooms).values([
      {
        id: room1Id,
        code: `S1-${runSuffix.slice(-6)}`,
        namePt: `Consultório Grade 1 ${runSuffix}`,
        roomType: "GENERAL",
        isActive: true,
      },
      {
        id: room2Id,
        code: `S2-${runSuffix.slice(-6)}`,
        namePt: `Consultório Grade 2 ${runSuffix}`,
        roomType: "GENERAL",
        isActive: true,
      },
    ]);

    await db.insert(professionals).values([
      {
        id: configuredProfId,
        userId: configuredDocUserId,
        councilType: "CRM",
        councilNumber: `S1${runSuffix.slice(-6)}`,
        councilUf: "BA",
        cboCode: "225125",
        defaultRoomId: room1Id,
        signatureTitlePt: `Dra. Camila Grade ${runSuffix}`,
        isActive: true,
      },
      {
        id: unconfiguredProfId,
        userId: unconfiguredDocUserId,
        councilType: "CRM",
        councilNumber: `S2${runSuffix.slice(-6)}`,
        councilUf: "BA",
        cboCode: "225125",
        defaultRoomId: room2Id,
        signatureTitlePt: `Dr. Rafael Padrão ${runSuffix}`,
        isActive: true,
      },
      {
        id: psychProfId,
        userId: psychUserId,
        councilType: "CRP",
        councilNumber: `03/${runSuffix.slice(-5)}`,
        councilUf: "BA",
        cboCode: "251510",
        defaultRoomId: room2Id,
        signatureTitlePt: `Psi. Luana Grade ${runSuffix}`,
        isActive: true,
      },
    ]);

    await db.insert(professionalSpecialties).values([
      {
        professionalId: configuredProfId,
        specialtyId,
        isPrimary: true,
      },
      {
        professionalId: unconfiguredProfId,
        specialtyId,
        isPrimary: true,
      },
    ]);

    await db.insert(patients).values({
      id: patientId,
      fullName: `Carlos Paciente ${runSuffix}`,
      socialName: `Carlinhos ${runSuffix}`,
      birthDate: "1988-03-22",
      biologicalSex: "MALE",
      phone: "71999991111",
      createdBy: secretaryUserId,
    });

    secretaryActor = {
      userId: secretaryUserId,
      roles: ["SECRETARY"],
      activeRole: "SECRETARY",
      isActive: true,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    };

    adminActor = {
      userId: adminUserId,
      roles: ["ADMIN"],
      activeRole: "ADMIN",
      isActive: true,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    };

    configuredDocActor = {
      userId: configuredDocUserId,
      roles: ["DOCTOR"],
      activeRole: "DOCTOR",
      isActive: true,
      professionalId: configuredProfId,
      councilType: "CRM",
      councilNumber: `S1${runSuffix.slice(-6)}`,
      councilActive: true,
    };

    psychActor = {
      userId: psychUserId,
      roles: ["PSYCHOLOGIST"],
      activeRole: "PSYCHOLOGIST",
      isActive: true,
      professionalId: psychProfId,
      councilType: "CRP",
      councilNumber: `03/${runSuffix.slice(-5)}`,
      councilActive: true,
    };

    inactiveActor = {
      userId: secretaryUserId,
      roles: ["SECRETARY"],
      isActive: false,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    };
  });

  afterAll(async () => {
    if (createdAppointmentIds.length > 0) {
      await db
        .delete(appointments)
        .where(inArray(appointments.id, createdAppointmentIds));
    }
    await db
      .delete(professionalSchedules)
      .where(
        inArray(professionalSchedules.professionalId, [
          configuredProfId,
          unconfiguredProfId,
          psychProfId,
        ]),
      );
    await pool.end();
  });

  describe("saveProfessionalSchedules, listProfessionalSchedules & deleteProfessionalScheduleBlock", () => {
    it("saves weekly blocks atomically with audit event, replaces on re-save, and deletes individual blocks", async () => {
      // Initial save: Monday morning + afternoon, Wednesday morning
      const saved = await saveProfessionalSchedules(
        secretaryActor,
        {
          professionalId: configuredProfId,
          blocks: [
            {
              dayOfWeek: 3, // Wednesday
              startTime: "09:00",
              endTime: "11:00",
              slotDurationMinutes: 30,
              roomId: room1Id,
            },
            {
              dayOfWeek: 1, // Monday morning
              startTime: "08:00",
              endTime: "10:00",
              slotDurationMinutes: 30,
              roomId: room1Id,
            },
            {
              dayOfWeek: 1, // Monday afternoon
              startTime: "14:00",
              endTime: "15:00",
              slotDurationMinutes: 30,
              roomId: room2Id,
            },
          ],
        },
        clientMeta,
        db,
      );

      expect(saved).toHaveLength(3);
      // Ordered by dayOfWeek, startTime
      expect(saved[0]?.dayOfWeek).toBe(1);
      expect(saved[0]?.startTime).toBe("08:00");
      expect(saved[0]?.endTime).toBe("10:00");
      expect(saved[0]?.slotDurationMinutes).toBe(30);
      expect(saved[1]?.dayOfWeek).toBe(1);
      expect(saved[1]?.startTime).toBe("14:00");
      expect(saved[2]?.dayOfWeek).toBe(3);

      // Verify fail-closed audit log recorded
      const auditRows = await db
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.resourceType, "professional_schedule"),
            eq(auditLogs.resourceId, configuredProfId),
            eq(auditLogs.action, "PROFESSIONAL_SCHEDULE_UPDATED"),
          ),
        );
      expect(auditRows.length).toBeGreaterThanOrEqual(1);
      expect(auditRows[0]?.actorId).toBe(secretaryUserId);

      // List returns ordered blocks for DOCTOR & PSYCHOLOGIST too
      const listedByDoc = await listProfessionalSchedules(
        configuredDocActor,
        { professionalId: configuredProfId },
        db,
      );
      expect(listedByDoc).toHaveLength(3);

      const listedByPsych = await listProfessionalSchedules(
        psychActor,
        { professionalId: configuredProfId },
        db,
      );
      expect(listedByPsych).toHaveLength(3);

      // Delete Wednesday block and verify audit log
      const wednesdayBlock = saved[2];
      expect(wednesdayBlock).toBeDefined();
      if (wednesdayBlock !== undefined) {
        const deleted = await deleteProfessionalScheduleBlock(
          adminActor,
          wednesdayBlock.id,
          clientMeta,
          db,
        );
        expect(deleted.id).toBe(wednesdayBlock.id);

        const afterDelete = await listProfessionalSchedules(
          secretaryActor,
          { professionalId: configuredProfId },
          db,
        );
        expect(afterDelete).toHaveLength(2);

        const [deleteAudit] = await db
          .select()
          .from(auditLogs)
          .where(
            and(
              eq(auditLogs.resourceType, "professional_schedule"),
              eq(auditLogs.resourceId, wednesdayBlock.id),
              eq(auditLogs.action, "PROFESSIONAL_SCHEDULE_DELETED"),
            ),
          );
        expect(deleteAudit).toBeDefined();
        expect(deleteAudit?.actorId).toBe(adminUserId);
      }

      // Deleting unknown block throws ScheduleBlockNotFoundError (404)
      await expect(
        deleteProfessionalScheduleBlock(secretaryActor, generateUuidV7(), clientMeta, db),
      ).rejects.toBeInstanceOf(ScheduleBlockNotFoundError);

      // Restore Wednesday block for subsequent slot-grid tests
      await saveProfessionalSchedules(
        secretaryActor,
        {
          professionalId: configuredProfId,
          blocks: [
            {
              dayOfWeek: 1,
              startTime: "08:00",
              endTime: "10:00",
              slotDurationMinutes: 30,
              roomId: room1Id,
            },
            {
              dayOfWeek: 1,
              startTime: "14:00",
              endTime: "15:00",
              slotDurationMinutes: 30,
              roomId: room2Id,
            },
            {
              dayOfWeek: 3,
              startTime: "09:00",
              endTime: "11:00",
              slotDurationMinutes: 30,
              roomId: room1Id,
            },
          ],
        },
        clientMeta,
        db,
      );
    });

    it("rejects overlapping blocks on the same day and endTime <= startTime with ZodError", async () => {
      await expect(
        saveProfessionalSchedules(
          secretaryActor,
          {
            professionalId: configuredProfId,
            blocks: [
              {
                dayOfWeek: 1,
                startTime: "08:00",
                endTime: "11:00",
                slotDurationMinutes: 30,
              },
              {
                dayOfWeek: 1,
                startTime: "10:30",
                endTime: "12:00",
                slotDurationMinutes: 30,
              },
            ],
          },
          clientMeta,
          db,
        ),
      ).rejects.toBeInstanceOf(ZodError);

      await expect(
        saveProfessionalSchedules(
          secretaryActor,
          {
            professionalId: configuredProfId,
            blocks: [
              {
                dayOfWeek: 2,
                startTime: "11:00",
                endTime: "10:00",
                slotDurationMinutes: 30,
              },
            ],
          },
          clientMeta,
          db,
        ),
      ).rejects.toBeInstanceOf(ZodError);
    });
  });

  describe("getDaySlotsGrid", () => {
    it("generates FREE & OCCUPIED slots, excludes CANCELLED appointments, and captures off-grid encaixes", async () => {
      // Book 08:30-09:00 on Monday (on-grid)
      const onGridAppt = await createAppointment(
        secretaryActor,
        {
          patientId,
          professionalId: configuredProfId,
          specialtyId,
          roomId: room1Id,
          scheduledStart: `${MONDAY_DATE}T08:30:00-03:00`,
          scheduledEnd: `${MONDAY_DATE}T09:00:00-03:00`,
        },
        clientMeta,
        db,
      );
      createdAppointmentIds.push(onGridAppt.id);

      // Book 09:00-09:30 and cancel it (should NOT occupy slot)
      const cancelledAppt = await createAppointment(
        secretaryActor,
        {
          patientId,
          professionalId: configuredProfId,
          specialtyId,
          roomId: room1Id,
          scheduledStart: `${MONDAY_DATE}T09:00:00-03:00`,
          scheduledEnd: `${MONDAY_DATE}T09:30:00-03:00`,
        },
        clientMeta,
        db,
      );
      createdAppointmentIds.push(cancelledAppt.id);
      await updateAppointment(
        secretaryActor,
        cancelledAppt.id,
        { status: "CANCELLED", cancellationReason: "Paciente desmarcou" },
        clientMeta,
        db,
      );

      // Book an off-grid encaixe during lunch (12:30-13:00)
      const lunchEncaixe = await createAppointment(
        secretaryActor,
        {
          patientId,
          professionalId: configuredProfId,
          specialtyId,
          roomId: room1Id,
          scheduledStart: `${MONDAY_DATE}T12:30:00-03:00`,
          scheduledEnd: `${MONDAY_DATE}T13:00:00-03:00`,
          isWalkIn: true,
        },
        clientMeta,
        db,
      );
      createdAppointmentIds.push(lunchEncaixe.id);

      const grid = await getDaySlotsGrid(
        secretaryActor,
        { date: MONDAY_DATE, professionalId: configuredProfId },
        db,
      );

      expect(grid.date).toBe(MONDAY_DATE);
      expect(grid.dayOfWeek).toBe(1);
      expect(grid.professionals).toHaveLength(1);

      const docGrid = grid.professionals[0];
      expect(docGrid).toBeDefined();
      if (docGrid === undefined) {
        return;
      }

      // Monday has 08:00-10:00 (4 slots) + 14:00-15:00 (2 slots) = 6 slots
      expect(docGrid.worksToday).toBe(true);
      expect(docGrid.isDefaultSchedule).toBe(false);
      expect(docGrid.slotDurationMinutes).toBe(30);
      expect(docGrid.totalSlots).toBe(6);
      expect(docGrid.bookedSlots).toBe(1);
      expect(docGrid.freeSlots).toBe(5);
      expect(docGrid.defaultSpecialtyId).toBe(specialtyId);
      expect(docGrid.defaultRoomId).toBe(room1Id);
      expect(docGrid.councilLabel).toContain("CRM-BA");

      const slot0830 = docGrid.slots.find((s) => s.startLabel === "08:30");
      expect(slot0830?.status).toBe("OCCUPIED");
      expect(slot0830?.appointments).toHaveLength(1);
      expect(slot0830?.appointments[0]?.id).toBe(onGridAppt.id);
      expect(slot0830?.appointments[0]?.patientDisplayName).toBe(`Carlinhos ${runSuffix}`);
      expect(slot0830?.appointments[0]?.isEncaixe).toBe(false);

      // Cancelled 09:00 slot is FREE
      const slot0900 = docGrid.slots.find((s) => s.startLabel === "09:00");
      expect(slot0900?.status).toBe("FREE");
      expect(slot0900?.appointments).toHaveLength(0);

      // Lunch encaixe appears in offGridAppointments with isEncaixe: true
      expect(docGrid.offGridAppointments).toHaveLength(1);
      expect(docGrid.offGridAppointments[0]?.id).toBe(lunchEncaixe.id);
      expect(docGrid.offGridAppointments[0]?.isEncaixe).toBe(true);
    });

    it("marks worksToday: false on configured off-days while still showing off-day encaixe appointments", async () => {
      // Configured doctor only works Mon (1) & Wed (3), so Tuesday (2) is an off-day
      const offDayEncaixe = await createAppointment(
        secretaryActor,
        {
          patientId,
          professionalId: configuredProfId,
          specialtyId,
          roomId: room1Id,
          scheduledStart: `${TUESDAY_DATE}T10:00:00-03:00`,
          scheduledEnd: `${TUESDAY_DATE}T10:30:00-03:00`,
          isWalkIn: true,
        },
        clientMeta,
        db,
      );
      createdAppointmentIds.push(offDayEncaixe.id);

      const grid = await getDaySlotsGrid(
        secretaryActor,
        { date: TUESDAY_DATE, professionalId: configuredProfId },
        db,
      );

      const docGrid = grid.professionals[0];
      expect(docGrid).toBeDefined();
      expect(docGrid?.worksToday).toBe(false);
      expect(docGrid?.isDefaultSchedule).toBe(false);
      expect(docGrid?.slots).toEqual([]);
      expect(docGrid?.totalSlots).toBe(0);
      expect(docGrid?.bookedSlots).toBe(0);
      expect(docGrid?.freeSlots).toBe(0);
      expect(docGrid?.offGridAppointments).toHaveLength(1);
      expect(docGrid?.offGridAppointments[0]?.id).toBe(offDayEncaixe.id);
      expect(docGrid?.offGridAppointments[0]?.isEncaixe).toBe(true);
    });

    it("generates fallback default slots (08:00-12:00 & 14:00-17:30, 30 min) for unconfigured doctors", async () => {
      const grid = await getDaySlotsGrid(
        secretaryActor,
        { date: TUESDAY_DATE, professionalId: unconfiguredProfId },
        db,
      );

      const docGrid = grid.professionals[0];
      expect(docGrid).toBeDefined();
      expect(docGrid?.worksToday).toBe(true);
      expect(docGrid?.isDefaultSchedule).toBe(true);
      expect(docGrid?.slotDurationMinutes).toBe(30);
      // 08:00-12:00 = 8 slots, 14:00-17:30 = 7 slots -> 15 slots total
      expect(docGrid?.totalSlots).toBe(15);
      expect(docGrid?.bookedSlots).toBe(0);
      expect(docGrid?.freeSlots).toBe(15);
      expect(docGrid?.slots[0]?.startLabel).toBe("08:00");
      expect(docGrid?.slots[docGrid.slots.length - 1]?.endLabel).toBe("17:30");
    });
  });

  describe("getWeekOccupancy", () => {
    it("returns Monday-Saturday (6 days) occupancy summary for the week containing date", async () => {
      const occupancy = await getWeekOccupancy(
        secretaryActor,
        { date: WEDNESDAY_DATE, professionalId: configuredProfId },
        db,
      );

      expect(occupancy.weekStart).toBe(MONDAY_DATE);
      expect(occupancy.weekEnd).toBe("2027-04-10");
      expect(occupancy.days).toHaveLength(6);

      const mon = occupancy.days[0];
      const tue = occupancy.days[1];
      const wed = occupancy.days[2];

      expect(mon?.date).toBe(MONDAY_DATE);
      expect(mon?.dayOfWeek).toBe(1);
      expect(mon?.professionals[0]?.worksToday).toBe(true);
      expect(mon?.professionals[0]?.totalSlots).toBe(6);
      expect(mon?.professionals[0]?.bookedSlots).toBe(1);
      expect(mon?.professionals[0]?.freeSlots).toBe(5);

      expect(tue?.date).toBe(TUESDAY_DATE);
      expect(tue?.dayOfWeek).toBe(2);
      expect(tue?.professionals[0]?.worksToday).toBe(false);
      expect(tue?.professionals[0]?.totalSlots).toBe(0);

      expect(wed?.date).toBe(WEDNESDAY_DATE);
      expect(wed?.dayOfWeek).toBe(3);
      expect(wed?.professionals[0]?.worksToday).toBe(true);
      expect(wed?.professionals[0]?.totalSlots).toBe(4); // 09:00-11:00, 30 min
      expect(wed?.professionals[0]?.bookedSlots).toBe(0);
      expect(wed?.professionals[0]?.freeSlots).toBe(4);
    });
  });

  describe("RBAC enforcement", () => {
    it("denies DOCTOR and PSYCHOLOGIST from saving or deleting schedules (403)", async () => {
      await expect(
        saveProfessionalSchedules(
          configuredDocActor,
          {
            professionalId: configuredProfId,
            blocks: [
              {
                dayOfWeek: 1,
                startTime: "08:00",
                endTime: "12:00",
                slotDurationMinutes: 30,
              },
            ],
          },
          clientMeta,
          db,
        ),
      ).rejects.toBeInstanceOf(AuthorizationError);

      await expect(
        saveProfessionalSchedules(
          psychActor,
          {
            professionalId: psychProfId,
            blocks: [],
          },
          clientMeta,
          db,
        ),
      ).rejects.toBeInstanceOf(AuthorizationError);

      await expect(
        deleteProfessionalScheduleBlock(configuredDocActor, generateUuidV7(), clientMeta, db),
      ).rejects.toBeInstanceOf(AuthorizationError);
    });

    it("scopes DOCTOR slot queries to their own professionalId and denies querying another professional", async () => {
      const ownGrid = await getDaySlotsGrid(
        configuredDocActor,
        { date: MONDAY_DATE },
        db,
      );
      expect(ownGrid.professionals).toHaveLength(1);
      expect(ownGrid.professionals[0]?.professionalId).toBe(configuredProfId);

      await expect(
        getDaySlotsGrid(
          configuredDocActor,
          { date: MONDAY_DATE, professionalId: unconfiguredProfId },
          db,
        ),
      ).rejects.toBeInstanceOf(AuthorizationError);

      await expect(
        getWeekOccupancy(
          configuredDocActor,
          { date: MONDAY_DATE, professionalId: unconfiguredProfId },
          db,
        ),
      ).rejects.toBeInstanceOf(AuthorizationError);

      await expect(
        listProfessionalSchedules(inactiveActor, {}, db),
      ).rejects.toBeInstanceOf(AuthorizationError);
    });
  });
});
