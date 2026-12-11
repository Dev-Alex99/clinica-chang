import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { AppDatabase } from "@/db";
import { patients, professionals, rooms, specialties, users } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { createAppointment } from "@/lib/appointments/appointment-service";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import {
  deleteProfessionalScheduleBlock,
  getDaySlotsGrid,
  listProfessionalSchedules,
  saveProfessionalSchedules,
} from "@/lib/schedules/schedule-service";
import type { SaveProfessionalSchedulesInput } from "@/lib/schedules/schedule-service";
import { lockProfessionalSchedule } from "@/db/row-locks";
import { fulfilledValue, inScope, raceBehindLock } from "@/test/concurrency";
import { createTestClinic, openClinicOwnerDatabase, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-schedule-versioning",
};

const DUMMY_HASH =
  "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

// Weeks no other suite uses, so clinic-wide calendar blocks elsewhere cannot interfere.
const MONDAY = "2031-03-10";
const TUESDAY = "2031-03-11";
const NEXT_MONDAY = "2031-03-17";

const MONDAY_TO_FRIDAY = [1, 2, 3, 4, 5] as const;

function at(date: string, hhmm: string): Date {
  return new Date(`${date}T${hhmm}:00-03:00`);
}

/** Moves the application clock to 07:00 in America/Bahia on `date`. */
function setClinicToday(date: string): void {
  vi.setSystemTime(at(date, "07:00"));
}

function weekdayHours(startTime: string, endTime: string) {
  return MONDAY_TO_FRIDAY.map((dayOfWeek) => ({
    dayOfWeek,
    startTime,
    endTime,
    slotDurationMinutes: 30,
  }));
}

describe("saving working hours versions them instead of rewriting history (clinica_chang_test)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let owner: ReturnType<typeof openClinicOwnerDatabase>;
  let db: AppDatabase;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);
  const secretaryUserId = generateUuidV7();
  const specialtyId = generateUuidV7();
  const roomId = generateUuidV7();
  const patientId = generateUuidV7();

  const secretary: AuthActor = {
    userId: secretaryUserId,
    roles: ["SECRETARY"],
    isActive: true,
    professionalId: null,
    councilType: null,
    councilNumber: null,
  };

  /** Creates a professional with no working hours; each test owns its own. */
  async function createProfessional(code: string): Promise<string> {
    const userId = generateUuidV7();
    const professionalId = generateUuidV7();
    await db.insert(users).values({
      id: userId,
      email: `sver.${code}.${runSuffix}@clinicachang.local`,
      passwordHash: DUMMY_HASH,
      fullName: `Dra. Versão ${code}`,
    });
    await db.insert(professionals).values({
      id: professionalId,
      userId,
      councilType: "CRM",
      councilNumber: `SVR${code}${runSuffix.slice(0, 6)}`,
      councilUf: "BA",
      cboCode: "225125",
      defaultRoomId: roomId,
      signatureTitlePt: `Profissional ${code} — CRM-BA`,
    });
    return professionalId;
  }

  function saveHours(professionalId: string, blocks: SaveProfessionalSchedulesInput["blocks"]) {
    return saveProfessionalSchedules(
      clinic.scope,
      secretary,
      { professionalId, blocks },
      CLIENT_META,
    );
  }

  function book(professionalId: string, date: string, start: string, end: string) {
    return createAppointment(
      clinic.scope,
      secretary,
      {
        patientId,
        professionalId,
        specialtyId,
        roomId,
        scheduledStart: at(date, start),
        scheduledEnd: at(date, end),
      },
      CLIENT_META,
    );
  }

  async function dayGrid(professionalId: string, date: string) {
    const grid = await getDaySlotsGrid(clinic.scope, secretary, { date, professionalId });
    return grid.professionals[0];
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    // Fixtures and the services of other batches, still unscoped, write into this clinic.
    owner = openClinicOwnerDatabase(clinic.clinicId);
    db = owner.db;

    await db.insert(users).values({
      id: secretaryUserId,
      email: `sver.sec.${runSuffix}@clinicachang.local`,
      passwordHash: DUMMY_HASH,
      fullName: "Rita Versões",
    });
    await db.insert(rooms).values({
      id: roomId,
      code: `SVR-${runSuffix.slice(0, 6)}`,
      namePt: `Consultório Versões ${runSuffix}`,
      roomType: "GENERAL",
    });
    await db.insert(specialties).values({
      id: specialtyId,
      code: `SVR_${runSuffix}`,
      namePt: `Clínica Geral Versões ${runSuffix}`,
      recordDomain: "MEDICAL",
      defaultDurationMin: 30,
    });
    await db.insert(patients).values({
      id: patientId,
      fullName: `Paciente Versões ${runSuffix}`,
      birthDate: "1979-07-01",
      biologicalSex: "FEMALE",
      phone: "71955554444",
      createdBy: secretaryUserId,
    });
  });

  afterAll(async () => {
    await owner.end();
    await databases.end();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("keeps yesterday's appointments inside yesterday's hours after the hours change today", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const professionalId = await createProfessional("H");

    setClinicToday(MONDAY);
    await saveHours(professionalId, weekdayHours("08:00", "10:00"));
    const mondayVisit = await book(professionalId, MONDAY, "08:30", "09:00");

    setClinicToday(TUESDAY);
    await saveHours(professionalId, weekdayHours("14:00", "16:00"));

    const monday = await dayGrid(professionalId, MONDAY);
    expect(monday?.slots.map((slot) => slot.startLabel)).toEqual([
      "08:00",
      "08:30",
      "09:00",
      "09:30",
    ]);
    expect(
      monday?.slots.find((slot) => slot.startLabel === "08:30")?.appointments.map((a) => a.id),
    ).toEqual([mondayVisit.id]);
    expect(monday?.offGridAppointments).toEqual([]);

    const tuesday = await dayGrid(professionalId, TUESDAY);
    expect(tuesday?.slots.map((slot) => slot.startLabel)).toEqual([
      "14:00",
      "14:30",
      "15:00",
      "15:30",
    ]);
  });

  it("creates no new version when the same hours are saved again, even on a later day", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const professionalId = await createProfessional("S");

    setClinicToday(MONDAY);
    const first = await saveHours(professionalId, weekdayHours("08:00", "12:00"));
    const sameDay = await saveHours(professionalId, weekdayHours("08:00", "12:00"));
    setClinicToday(TUESDAY);
    const nextDay = await saveHours(professionalId, weekdayHours("08:00", "12:00"));

    expect(first).toHaveLength(5);
    expect(sameDay.map((block) => block.id)).toEqual(first.map((block) => block.id));
    expect(nextDay.map((block) => block.id)).toEqual(first.map((block) => block.id));
    expect((await dayGrid(professionalId, MONDAY))?.totalSlots).toBe(8);
  });

  it("books future dates only against the hours in force on that date", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const professionalId = await createProfessional("F");

    setClinicToday(MONDAY);
    await saveHours(professionalId, weekdayHours("08:00", "10:00"));
    setClinicToday(TUESDAY);
    await saveHours(professionalId, weekdayHours("14:00", "16:00"));

    await expect(book(professionalId, NEXT_MONDAY, "08:30", "09:00")).rejects.toMatchObject({
      statusCode: 422,
      userMessagePtBr:
        "Fora do horário de atendimento do profissional. Use encaixe para agendar mesmo assim.",
    });
    await expect(book(professionalId, NEXT_MONDAY, "14:00", "14:30")).resolves.toMatchObject({
      professionalId,
    });

    const nextMonday = await dayGrid(professionalId, NEXT_MONDAY);
    expect(nextMonday?.slots.map((slot) => slot.startLabel)).toEqual([
      "14:00",
      "14:30",
      "15:00",
      "15:30",
    ]);
  });

  it("lists only the current version and keeps the windows that did not change", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const professionalId = await createProfessional("L");
    const monday = { dayOfWeek: 1, startTime: "08:00", endTime: "10:00", slotDurationMinutes: 30 };
    const wednesday = {
      dayOfWeek: 3,
      startTime: "08:00",
      endTime: "10:00",
      slotDurationMinutes: 30,
    };

    setClinicToday(MONDAY);
    const [, keptWednesday] = await saveHours(professionalId, [monday, wednesday]);
    setClinicToday(TUESDAY);
    await saveHours(professionalId, [
      { ...monday, startTime: "09:00", endTime: "11:00" },
      wednesday,
    ]);

    const listed = await listProfessionalSchedules(clinic.scope, secretary, { professionalId });
    expect(listed.map((block) => [block.dayOfWeek, block.startTime, block.endTime])).toEqual([
      [1, "09:00", "11:00"],
      [3, "08:00", "10:00"],
    ]);
    expect(listed[1]?.id).toBe(keptWednesday?.id);
  });

  it("keeps a deleted window on the past days it governed", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const professionalId = await createProfessional("D");

    setClinicToday(MONDAY);
    const [mondayWindow] = await saveHours(professionalId, [
      { dayOfWeek: 1, startTime: "08:00", endTime: "09:00", slotDurationMinutes: 30 },
    ]);
    setClinicToday(TUESDAY);
    await deleteProfessionalScheduleBlock(
      clinic.scope,
      secretary,
      mondayWindow?.id ?? "",
      CLIENT_META,
    );

    expect(await listProfessionalSchedules(clinic.scope, secretary, { professionalId })).toEqual(
      [],
    );
    expect((await dayGrid(professionalId, MONDAY))?.slots.map((slot) => slot.startLabel)).toEqual([
      "08:00",
      "08:30",
    ]);
    expect((await dayGrid(professionalId, NEXT_MONDAY))?.slots).toEqual([]);
  });

  it("serializes deleting a window with saving its professional's hours", async () => {
    const professionalId = await createProfessional("R");
    const [window] = await saveHours(professionalId, [
      { dayOfWeek: 1, startTime: "08:00", endTime: "09:00", slotDurationMinutes: 30 },
    ]);

    const [deleted] = await raceBehindLock({
      observer: databases.owner,
      open: inScope(clinic.scope),
      hold: (tx) => lockProfessionalSchedule(tx, professionalId),
      racers: [
        () =>
          deleteProfessionalScheduleBlock(clinic.scope, secretary, window?.id ?? "", CLIENT_META),
      ],
    });

    expect(fulfilledValue(deleted)).toMatchObject({ id: window?.id });
    expect(await listProfessionalSchedules(clinic.scope, secretary, { professionalId })).toEqual(
      [],
    );
  });
});
