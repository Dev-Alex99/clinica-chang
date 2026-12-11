import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { AppDatabase } from "@/db";
import { professionals, users } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import type { AuthActor } from "@/lib/auth/roles";
import {
  getDaySlotsGrid,
  getWeekOccupancy,
  saveProfessionalSchedules,
} from "@/lib/schedules/schedule-service";
import { configureWorkingHours, MONDAY_TO_FRIDAY } from "@/test/fixtures/working-hours";
import { createTestClinic, openClinicOwnerDatabase, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";

const DUMMY_HASH =
  "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

// A week no other suite uses: Monday 2028-05-15 to Saturday 2028-05-20.
const MONDAY = "2028-05-15";
const TUESDAY = "2028-05-16";
const WEDNESDAY = "2028-05-17";
const THURSDAY = "2028-05-18";

describe("agenda grid honours the validity period of working hours (clinica_chang_test)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let owner: ReturnType<typeof openClinicOwnerDatabase>;
  let db: AppDatabase;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);
  const secretaryUserId = generateUuidV7();
  const locumUserId = generateUuidV7();
  const locumId = generateUuidV7();
  const newcomerUserId = generateUuidV7();
  const newcomerId = generateUuidV7();

  const secretary: AuthActor = {
    userId: secretaryUserId,
    roles: ["SECRETARY"],
    isActive: true,
    professionalId: null,
    councilType: null,
    councilNumber: null,
  };

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    // Fixtures and the services of other batches, still unscoped, write into this clinic.
    owner = openClinicOwnerDatabase(clinic.clinicId);
    db = owner.db;

    await db.insert(users).values([
      {
        id: secretaryUserId,
        email: `sv.sec.${runSuffix}@clinicachang.local`,
        passwordHash: DUMMY_HASH,
        fullName: "Rita Vigência",
      },
      {
        id: locumUserId,
        email: `sv.doc.${runSuffix}@clinicachang.local`,
        passwordHash: DUMMY_HASH,
        fullName: "Dra. Tânia Plantonista",
      },
      {
        id: newcomerUserId,
        email: `sv.new.${runSuffix}@clinicachang.local`,
        passwordHash: DUMMY_HASH,
        fullName: "Dr. Nilo Recém-Chegado",
      },
    ]);

    await db.insert(professionals).values(
      [
        { id: locumId, userId: locumUserId, code: "L" },
        { id: newcomerId, userId: newcomerUserId, code: "N" },
      ].map((prof) => ({
        id: prof.id,
        userId: prof.userId,
        councilType: "CRM" as const,
        councilNumber: `SV${prof.code}${runSuffix.slice(0, 7)}`,
        councilUf: "BA",
        cboCode: "225125",
        signatureTitlePt: `Profissional ${prof.code} — CRM-BA`,
      })),
    );

    // Monday to Friday 08:00–10:00 (four 30-minute slots), in force only Tuesday to Wednesday.
    await configureWorkingHours(
      db,
      [locumId],
      [
        {
          days: MONDAY_TO_FRIDAY,
          startTime: "08:00",
          endTime: "10:00",
          validFrom: TUESDAY,
          validUntil: WEDNESDAY,
        },
      ],
    );
  });

  afterAll(async () => {
    await owner.end();
    await databases.end();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  async function dayGrid(date: string) {
    const grid = await getDaySlotsGrid(clinic.scope, secretary, { date, professionalId: locumId });
    return grid.professionals[0];
  }

  it("offers no slots before the hours come into force", async () => {
    const grid = await dayGrid(MONDAY);

    expect(grid?.worksToday).toBe(false);
    expect(grid?.hasConfiguredSchedule).toBe(false);
    expect(grid?.slots).toEqual([]);
    expect(grid?.freeSlots).toBe(0);
  });

  it("offers no slots after the hours expire", async () => {
    const grid = await dayGrid(THURSDAY);

    expect(grid?.worksToday).toBe(false);
    expect(grid?.hasConfiguredSchedule).toBe(false);
    expect(grid?.slots).toEqual([]);
  });

  it("offers the slots on the first and the last day the hours are in force", async () => {
    const first = await dayGrid(TUESDAY);
    const last = await dayGrid(WEDNESDAY);

    expect(first?.slots.map((slot) => slot.startLabel)).toEqual([
      "08:00",
      "08:30",
      "09:00",
      "09:30",
    ]);
    expect(last?.freeSlots).toBe(4);
  });

  it("counts week occupancy only on the days the hours are in force", async () => {
    const week = await getWeekOccupancy(clinic.scope, secretary, {
      date: WEDNESDAY,
      professionalId: locumId,
    });

    expect(week.days.map((day) => [day.date, day.professionals[0]?.totalSlots])).toEqual([
      [MONDAY, 0],
      [TUESDAY, 4],
      [WEDNESDAY, 4],
      [THURSDAY, 0],
      ["2028-05-19", 0],
      ["2028-05-20", 0],
    ]);
  });

  it("puts hours saved late in the evening in force on that same America/Bahia day", async () => {
    // 22:30 in Bahia is already the next day in UTC.
    const savedOn = "2026-01-05";
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(`${savedOn}T22:30:00-03:00`));

    await saveProfessionalSchedules(
      clinic.scope,
      secretary,
      {
        professionalId: newcomerId,
        blocks: [{ dayOfWeek: 1, startTime: "23:00", endTime: "23:30" }],
      },
      undefined,
    );
    const grid = await getDaySlotsGrid(clinic.scope, secretary, {
      date: savedOn,
      professionalId: newcomerId,
    });

    expect(grid.professionals[0]?.slots.map((slot) => slot.startLabel)).toEqual(["23:00"]);
  });
});
