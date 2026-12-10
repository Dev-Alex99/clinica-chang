import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import type { AppDatabase } from "@/db";
import {
  auditLogs,
  patients,
  professionals,
  professionalSpecialties,
  rooms,
  specialties,
  users,
} from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { createAppointment } from "@/lib/appointments/appointment-service";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import {
  CalendarScheduleBlockNotFoundError,
  CalendarScheduleBlockValidationError,
  createScheduleBlock,
  deleteScheduleBlock,
  listScheduleBlocks,
} from "@/lib/schedules/schedule-blocks-service";
import {
  getDaySlotsGrid,
  getWeekOccupancy,
  saveProfessionalSchedules,
} from "@/lib/schedules/schedule-service";
import { createTestClinic, openClinicOwnerDatabase, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";

describe("Schedule Blocks (Holidays & Vacations) Service + Slot Grid Integration", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let owner: ReturnType<typeof openClinicOwnerDatabase>;
  let db: AppDatabase;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-12);

  let secretaryUserId: string;
  let adminUserId: string;
  let doc1UserId: string;
  let doc2UserId: string;
  let psychUserId: string;

  let doc1ProfId: string;
  let doc2ProfId: string;
  let psychProfId: string;

  let specialtyId: string;
  let roomId: string;
  let patientId: string;

  let secretaryActor: AuthActor;
  let adminActor: AuthActor;
  let doc1Actor: AuthActor;
  let psychActor: AuthActor;
  let inactiveActor: AuthActor;

  const clientMeta = {
    ipAddress: "127.0.0.1",
    userAgent: "vitest-schedule-blocks/1.0",
  } as const;

  // Week of 2027-05-10 (Monday) to 2027-05-15 (Saturday)
  const MONDAY_DATE = "2027-05-10"; // dayOfWeek = 1
  const TUESDAY_DATE = "2027-05-11"; // dayOfWeek = 2
  const WEDNESDAY_DATE = "2027-05-12"; // dayOfWeek = 3

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    // Fixtures and the services of other batches, still unscoped, write into this clinic.
    owner = openClinicOwnerDatabase(clinic.clinicId);
    db = owner.db;

    secretaryUserId = generateUuidV7();
    adminUserId = generateUuidV7();
    doc1UserId = generateUuidV7();
    doc2UserId = generateUuidV7();
    psychUserId = generateUuidV7();

    doc1ProfId = generateUuidV7();
    doc2ProfId = generateUuidV7();
    psychProfId = generateUuidV7();

    specialtyId = generateUuidV7();
    roomId = generateUuidV7();
    patientId = generateUuidV7();

    await db.insert(users).values([
      {
        id: secretaryUserId,
        email: `sec-blk-${runSuffix}@clinicachang.local`,
        passwordHash: "scrypt$test$hash",
        fullName: `Secretária Bloqueios ${runSuffix}`,
        isActive: true,
      },
      {
        id: adminUserId,
        email: `adm-blk-${runSuffix}@clinicachang.local`,
        passwordHash: "scrypt$test$hash",
        fullName: `Admin Bloqueios ${runSuffix}`,
        isActive: true,
      },
      {
        id: doc1UserId,
        email: `doc1-blk-${runSuffix}@clinicachang.local`,
        passwordHash: "scrypt$test$hash",
        fullName: `Dra. Helena Bloqueio ${runSuffix}`,
        isActive: true,
      },
      {
        id: doc2UserId,
        email: `doc2-blk-${runSuffix}@clinicachang.local`,
        passwordHash: "scrypt$test$hash",
        fullName: `Dr. Marcos Bloqueio ${runSuffix}`,
        isActive: true,
      },
      {
        id: psychUserId,
        email: `psy-blk-${runSuffix}@clinicachang.local`,
        passwordHash: "scrypt$test$hash",
        fullName: `Psi. Beatriz Bloqueio ${runSuffix}`,
        isActive: true,
      },
    ]);

    await db.insert(specialties).values({
      id: specialtyId,
      code: `BLK_SPEC_${runSuffix}`,
      namePt: `Clínica Geral Bloqueio ${runSuffix}`,
      recordDomain: "MEDICAL",
      defaultDurationMin: 30,
      isActive: true,
    });

    await db.insert(rooms).values({
      id: roomId,
      code: `B1-${runSuffix.slice(-6)}`,
      namePt: `Consultório Bloqueio ${runSuffix}`,
      roomType: "GENERAL",
      isActive: true,
    });

    await db.insert(professionals).values([
      {
        id: doc1ProfId,
        userId: doc1UserId,
        councilType: "CRM",
        councilNumber: `B1${runSuffix.slice(-6)}`,
        councilUf: "BA",
        cboCode: "225125",
        defaultRoomId: roomId,
        signatureTitlePt: `Dra. Helena Bloqueio ${runSuffix}`,
        isActive: true,
      },
      {
        id: doc2ProfId,
        userId: doc2UserId,
        councilType: "CRM",
        councilNumber: `B2${runSuffix.slice(-6)}`,
        councilUf: "BA",
        cboCode: "225125",
        defaultRoomId: roomId,
        signatureTitlePt: `Dr. Marcos Bloqueio ${runSuffix}`,
        isActive: true,
      },
      {
        id: psychProfId,
        userId: psychUserId,
        councilType: "CRP",
        councilNumber: `03/${runSuffix.slice(-5)}`,
        councilUf: "BA",
        cboCode: "251510",
        defaultRoomId: roomId,
        signatureTitlePt: `Psi. Beatriz Bloqueio ${runSuffix}`,
        isActive: true,
      },
    ]);

    await db.insert(professionalSpecialties).values([
      {
        professionalId: doc1ProfId,
        specialtyId,
        isPrimary: true,
      },
      {
        professionalId: doc2ProfId,
        specialtyId,
        isPrimary: true,
      },
    ]);

    await db.insert(patients).values({
      id: patientId,
      fullName: `Paciente Bloqueio ${runSuffix}`,
      birthDate: "1990-07-15",
      biologicalSex: "FEMALE",
      phone: "71988882222",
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

    doc1Actor = {
      userId: doc1UserId,
      roles: ["DOCTOR"],
      activeRole: "DOCTOR",
      isActive: true,
      professionalId: doc1ProfId,
      councilType: "CRM",
      councilNumber: `B1${runSuffix.slice(-6)}`,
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

    // Configure both doctors with Mon/Tue/Wed 08:00-10:00 (4 slots of 30 min)
    for (const profId of [doc1ProfId, doc2ProfId]) {
      await saveProfessionalSchedules(
        clinic.scope,
        secretaryActor,
        {
          professionalId: profId,
          blocks: [
            { dayOfWeek: 1, startTime: "08:00", endTime: "10:00", slotDurationMinutes: 30, roomId },
            { dayOfWeek: 2, startTime: "08:00", endTime: "10:00", slotDurationMinutes: 30, roomId },
            { dayOfWeek: 3, startTime: "08:00", endTime: "10:00", slotDurationMinutes: 30, roomId },
          ],
        },
        clientMeta,
      );
    }
  });

  afterAll(async () => {
    await owner.end();
    await databases.end();
  });

  describe("Clinic-wide holiday block, slot grid, week occupancy & deletion restoration", () => {
    it("blocks all doctors in getDaySlotsGrid & getWeekOccupancy, preserves booked appointments in offGridAppointments, and restores free slots upon deletion", async () => {
      // Pre-existing appointment on Monday 08:30 for doc1
      const existingAppt = await createAppointment(clinic.scope, secretaryActor, {
        patientId,
        professionalId: doc1ProfId,
        specialtyId,
        roomId,
        scheduledStart: `${MONDAY_DATE}T08:30:00-03:00`,
        scheduledEnd: `${MONDAY_DATE}T09:00:00-03:00`,
      }, clientMeta);

      // Create clinic-wide holiday block on Monday (professionalId: null, full-day)
      const holiday = await createScheduleBlock(
        clinic.scope,
        secretaryActor,
        {
          professionalId: null,
          startDate: MONDAY_DATE,
          endDate: MONDAY_DATE,
          blockType: "HOLIDAY",
          reason: "Feriado Municipal",
        },
        clientMeta,
      );

      expect(holiday.professionalId).toBeNull();
      expect(holiday.professionalName).toBe("Toda a Clínica");
      expect(holiday.blockType).toBe("HOLIDAY");
      expect(holiday.startTime).toBeNull();
      expect(holiday.endTime).toBeNull();

      // Verify SCHEDULE_BLOCK_CREATED audit log
      const [createdAudit] = await db
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.resourceType, "schedule_block"),
            eq(auditLogs.resourceId, holiday.id),
            eq(auditLogs.action, "SCHEDULE_BLOCK_CREATED"),
          ),
        );
      expect(createdAudit).toBeDefined();
      expect(createdAudit?.actorId).toBe(secretaryUserId);

      // List is readable by DOCTOR and PSYCHOLOGIST as well
      const docListed = await listScheduleBlocks(
        clinic.scope,
        doc1Actor,
        { fromDate: MONDAY_DATE, toDate: MONDAY_DATE },
      );
      expect(docListed.some((b) => b.id === holiday.id && b.professionalName === "Toda a Clínica")).toBe(true);

      const psychListed = await listScheduleBlocks(
        clinic.scope,
        psychActor,
        { fromDate: MONDAY_DATE, toDate: MONDAY_DATE },
      );
      expect(psychListed.some((b) => b.id === holiday.id)).toBe(true);

      // Check getDaySlotsGrid for doc1 and doc2 on Monday
      const doc1DayGrid = await getDaySlotsGrid(
        clinic.scope,
        secretaryActor,
        { date: MONDAY_DATE, professionalId: doc1ProfId },
      );
      const doc1Grid = doc1DayGrid.professionals[0];
      expect(doc1Grid).toBeDefined();
      expect(doc1Grid?.worksToday).toBe(false);
      expect(doc1Grid?.blockedReason).toBe("Feriado Municipal");
      expect(doc1Grid?.blockType).toBe("HOLIDAY");
      expect(doc1Grid?.slots).toEqual([]);
      expect(doc1Grid?.totalSlots).toBe(0);
      expect(doc1Grid?.freeSlots).toBe(0);
      // Already-booked appointment must NOT disappear -> kept in offGridAppointments
      expect(doc1Grid?.offGridAppointments).toHaveLength(1);
      expect(doc1Grid?.offGridAppointments[0]?.id).toBe(existingAppt.id);

      const doc2DayGrid = await getDaySlotsGrid(
        clinic.scope,
        secretaryActor,
        { date: MONDAY_DATE, professionalId: doc2ProfId },
      );
      const doc2Grid = doc2DayGrid.professionals[0];
      expect(doc2Grid?.worksToday).toBe(false);
      expect(doc2Grid?.blockedReason).toBe("Feriado Municipal");
      expect(doc2Grid?.blockType).toBe("HOLIDAY");
      expect(doc2Grid?.slots).toEqual([]);
      expect(doc2Grid?.freeSlots).toBe(0);

      // Check getWeekOccupancy reflects blocked Monday for both doctors
      const weekDoc1 = await getWeekOccupancy(
        clinic.scope,
        secretaryActor,
        { date: MONDAY_DATE, professionalId: doc1ProfId },
      );
      const monDoc1 = weekDoc1.days.find((d) => d.date === MONDAY_DATE)?.professionals[0];
      expect(monDoc1?.worksToday).toBe(false);
      expect(monDoc1?.blockedReason).toBe("Feriado Municipal");
      expect(monDoc1?.blockType).toBe("HOLIDAY");
      expect(monDoc1?.freeSlots).toBe(0);

      const tueDoc1 = weekDoc1.days.find((d) => d.date === TUESDAY_DATE)?.professionals[0];
      expect(tueDoc1?.worksToday).toBe(true);
      expect(tueDoc1?.blockedReason).toBeNull();
      expect(tueDoc1?.freeSlots).toBe(4);

      // Delete the holiday block (by ADMIN) and verify audit log + restoration of free slots
      const deleted = await deleteScheduleBlock(clinic.scope, adminActor, holiday.id, clientMeta);
      expect(deleted.id).toBe(holiday.id);
      expect(deleted.professionalName).toBe("Toda a Clínica");

      const [deletedAudit] = await db
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.resourceType, "schedule_block"),
            eq(auditLogs.resourceId, holiday.id),
            eq(auditLogs.action, "SCHEDULE_BLOCK_DELETED"),
          ),
        );
      expect(deletedAudit).toBeDefined();
      expect(deletedAudit?.actorId).toBe(adminUserId);

      // Verify slots are restored after deletion
      const restoredDoc1 = await getDaySlotsGrid(
        clinic.scope,
        secretaryActor,
        { date: MONDAY_DATE, professionalId: doc1ProfId },
      );
      expect(restoredDoc1.professionals[0]?.worksToday).toBe(true);
      expect(restoredDoc1.professionals[0]?.blockedReason).toBeNull();
      expect(restoredDoc1.professionals[0]?.totalSlots).toBe(4);
      expect(restoredDoc1.professionals[0]?.bookedSlots).toBe(1);
      expect(restoredDoc1.professionals[0]?.freeSlots).toBe(3);

      const restoredDoc2 = await getDaySlotsGrid(
        clinic.scope,
        secretaryActor,
        { date: MONDAY_DATE, professionalId: doc2ProfId },
      );
      expect(restoredDoc2.professionals[0]?.worksToday).toBe(true);
      expect(restoredDoc2.professionals[0]?.freeSlots).toBe(4);
    });
  });

  describe("Partial-day blocks", () => {
    it("marks only overlapping slots as BLOCKED without counting them as freeSlots, scoped to the professional", async () => {
      // Partial block on Tuesday 08:30-09:30 for doc1 only (overlaps 08:30-09:00 and 09:00-09:30)
      const partialBlock = await createScheduleBlock(
        clinic.scope,
        secretaryActor,
        {
          professionalId: doc1ProfId,
          startDate: TUESDAY_DATE,
          endDate: TUESDAY_DATE,
          startTime: "08:30",
          endTime: "09:30",
          blockType: "UNAVAILABLE",
          reason: "Reunião clínica",
        },
        clientMeta,
      );

      expect(partialBlock.professionalId).toBe(doc1ProfId);
      expect(partialBlock.professionalName).toBe(`Dra. Helena Bloqueio ${runSuffix}`);

      const doc1GridResult = await getDaySlotsGrid(
        clinic.scope,
        secretaryActor,
        { date: TUESDAY_DATE, professionalId: doc1ProfId },
      );
      const doc1Grid = doc1GridResult.professionals[0];
      expect(doc1Grid).toBeDefined();
      expect(doc1Grid?.worksToday).toBe(true);
      expect(doc1Grid?.blockedReason).toBeNull();
      expect(doc1Grid?.totalSlots).toBe(4);
      expect(doc1Grid?.bookedSlots).toBe(0);
      // 2 of 4 slots are BLOCKED -> only 2 freeSlots
      expect(doc1Grid?.freeSlots).toBe(2);

      const slot0800 = doc1Grid?.slots.find((s) => s.startLabel === "08:00");
      const slot0830 = doc1Grid?.slots.find((s) => s.startLabel === "08:30");
      const slot0900 = doc1Grid?.slots.find((s) => s.startLabel === "09:00");
      const slot0930 = doc1Grid?.slots.find((s) => s.startLabel === "09:30");

      expect(slot0800?.status).toBe("FREE");
      expect(slot0800?.blockedReason).toBeNull();
      expect(slot0830?.status).toBe("BLOCKED");
      expect(slot0830?.blockedReason).toBe("Reunião clínica");
      expect(slot0900?.status).toBe("BLOCKED");
      expect(slot0900?.blockedReason).toBe("Reunião clínica");
      expect(slot0930?.status).toBe("FREE");
      expect(slot0930?.blockedReason).toBeNull();

      // Week occupancy also reflects freeSlots = 2 for doc1 on Tuesday
      const weekDoc1 = await getWeekOccupancy(
        clinic.scope,
        secretaryActor,
        { date: TUESDAY_DATE, professionalId: doc1ProfId },
      );
      const tueSummary = weekDoc1.days.find((d) => d.date === TUESDAY_DATE)?.professionals[0];
      expect(tueSummary?.worksToday).toBe(true);
      expect(tueSummary?.totalSlots).toBe(4);
      expect(tueSummary?.freeSlots).toBe(2);

      // doc2 is unaffected by doc1's block
      const doc2GridResult = await getDaySlotsGrid(
        clinic.scope,
        secretaryActor,
        { date: TUESDAY_DATE, professionalId: doc2ProfId },
      );
      expect(doc2GridResult.professionals[0]?.freeSlots).toBe(4);
      expect(doc2GridResult.professionals[0]?.slots.every((s) => s.status === "FREE")).toBe(true);

      // Deleting partial block restores all 4 free slots
      await deleteScheduleBlock(clinic.scope, secretaryActor, partialBlock.id, clientMeta);
      const restored = await getDaySlotsGrid(
        clinic.scope,
        secretaryActor,
        { date: TUESDAY_DATE, professionalId: doc1ProfId },
      );
      expect(restored.professionals[0]?.freeSlots).toBe(4);
      expect(restored.professionals[0]?.slots.every((s) => s.status === "FREE")).toBe(true);
    });
  });

  describe("Validation, 404 & RBAC", () => {
    it("validates date range, partial time pairs, missing professional, and 404 on delete", async () => {
      // endDate < startDate
      await expect(
        createScheduleBlock(
          clinic.scope,
          secretaryActor,
          {
            startDate: WEDNESDAY_DATE,
            endDate: MONDAY_DATE,
            blockType: "VACATION",
            reason: "Datas invertidas",
          },
          clientMeta,
        ),
      ).rejects.toBeInstanceOf(ZodError);

      // Only startTime without endTime
      await expect(
        createScheduleBlock(
          clinic.scope,
          secretaryActor,
          {
            startDate: WEDNESDAY_DATE,
            endDate: WEDNESDAY_DATE,
            startTime: "08:00",
            blockType: "UNAVAILABLE",
            reason: "Sem horário final",
          },
          clientMeta,
        ),
      ).rejects.toBeInstanceOf(ZodError);

      // endTime <= startTime
      await expect(
        createScheduleBlock(
          clinic.scope,
          secretaryActor,
          {
            startDate: WEDNESDAY_DATE,
            endDate: WEDNESDAY_DATE,
            startTime: "10:00",
            endTime: "09:00",
            blockType: "MAINTENANCE",
            reason: "Horários invertidos",
          },
          clientMeta,
        ),
      ).rejects.toBeInstanceOf(ZodError);

      // Unknown professionalId
      await expect(
        createScheduleBlock(
          clinic.scope,
          secretaryActor,
          {
            professionalId: generateUuidV7(),
            startDate: WEDNESDAY_DATE,
            endDate: WEDNESDAY_DATE,
            blockType: "VACATION",
            reason: "Profissional inexistente",
          },
          clientMeta,
        ),
      ).rejects.toBeInstanceOf(CalendarScheduleBlockValidationError);

      // Deleting unknown ID throws 404
      await expect(
        deleteScheduleBlock(clinic.scope, secretaryActor, generateUuidV7(), clientMeta),
      ).rejects.toBeInstanceOf(CalendarScheduleBlockNotFoundError);
    });

    it("enforces RBAC: denies DOCTOR and PSYCHOLOGIST from creating or deleting blocks", async () => {
      await expect(
        createScheduleBlock(
          clinic.scope,
          doc1Actor,
          {
            professionalId: doc1ProfId,
            startDate: WEDNESDAY_DATE,
            endDate: WEDNESDAY_DATE,
            blockType: "VACATION",
            reason: "Tentativa médico",
          },
          clientMeta,
        ),
      ).rejects.toBeInstanceOf(AuthorizationError);

      await expect(
        createScheduleBlock(
          clinic.scope,
          psychActor,
          {
            professionalId: psychProfId,
            startDate: WEDNESDAY_DATE,
            endDate: WEDNESDAY_DATE,
            blockType: "VACATION",
            reason: "Tentativa psicólogo",
          },
          clientMeta,
        ),
      ).rejects.toBeInstanceOf(AuthorizationError);

      await expect(
        deleteScheduleBlock(clinic.scope, doc1Actor, generateUuidV7(), clientMeta),
      ).rejects.toBeInstanceOf(AuthorizationError);

      await expect(
        deleteScheduleBlock(clinic.scope, psychActor, generateUuidV7(), clientMeta),
      ).rejects.toBeInstanceOf(AuthorizationError);

      await expect(
        listScheduleBlocks(clinic.scope, inactiveActor, {}),
      ).rejects.toBeInstanceOf(AuthorizationError);
    });
  });
});
