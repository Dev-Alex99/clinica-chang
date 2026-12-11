import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { AppDatabase } from "@/db";
import * as schema from "@/db/schema";
import { appointments, patients, professionals, rooms, specialties, users } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { formatDateInClinicTimezone } from "@/lib/appointments/appointment-schemas";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { checkInEncounter, mapEncounterRouteError } from "./encounter-service";
import { clinicSessionOptions, legacyClinicScope } from "@/test/test-clinic";
import { LEGACY_CLINIC_ID } from "@/db/clinic-id";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-check-in-date",
};

const DUMMY_HASH =
  "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

describe("check-in only accepts appointments scheduled for today in America/Bahia (clinica_chang_test)", () => {
  let pool: Pool;
  let db: AppDatabase;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);
  const today = formatDateInClinicTimezone(new Date());

  const secretaryUserId = generateUuidV7();
  const doctorUserId = generateUuidV7();
  const professionalId = generateUuidV7();
  const specialtyId = generateUuidV7();
  const roomId = generateUuidV7();
  const patientId = generateUuidV7();

  const secretaryActor: AuthActor = {
    userId: secretaryUserId,
    roles: ["SECRETARY"],
    isActive: true,
    professionalId: null,
    councilType: null,
    councilNumber: null,
  };

  async function bookAppointment(start: Date): Promise<string> {
    const id = generateUuidV7();
    await db.insert(appointments).values({
      id,
      patientId,
      professionalId,
      specialtyId,
      roomId,
      scheduledStart: start,
      scheduledEnd: new Date(start.getTime() + 20 * 60 * 1000),
      appointmentType: "FOLLOW_UP",
      status: "CONFIRMED",
      createdBy: secretaryUserId,
    });
    return id;
  }

  function checkIn(appointmentId: string) {
    return checkInEncounter(
      legacyClinicScope(db),
      secretaryActor,
      { appointmentId, priorityLevel: "NORMAL" },
      CLIENT_META,
    );
  }

  beforeAll(async () => {
    pool = new Pool({
      connectionString: inject("testDatabaseUrl"),
      options: clinicSessionOptions(LEGACY_CLINIC_ID),
    });
    db = drizzle(pool, { schema });

    await db.insert(users).values([
      {
        id: secretaryUserId,
        email: `date.sec.${runSuffix}@clinicachang.local`,
        passwordHash: DUMMY_HASH,
        fullName: "Rita Recepção",
      },
      {
        id: doctorUserId,
        email: `date.doc.${runSuffix}@clinicachang.local`,
        passwordHash: DUMMY_HASH,
        fullName: "Dr. Paulo Calendário",
      },
    ]);
    await db.insert(rooms).values({
      id: roomId,
      code: `DT-${runSuffix.slice(0, 6)}`,
      namePt: `Consultório Data ${runSuffix}`,
      roomType: "GENERAL",
    });
    await db.insert(specialties).values({
      id: specialtyId,
      code: `DT_${runSuffix}`,
      namePt: `Clínica Geral Data ${runSuffix}`,
      recordDomain: "MEDICAL",
      payloadSchemaKey: "general_medicine_v1",
      defaultDurationMin: 20,
    });
    await db.insert(professionals).values({
      id: professionalId,
      userId: doctorUserId,
      councilType: "CRM",
      councilNumber: `DT${runSuffix.slice(0, 8)}`,
      councilUf: "BA",
      cboCode: "225125",
      defaultRoomId: roomId,
      signatureTitlePt: `Dr. Paulo Calendário — CRM-BA DT${runSuffix.slice(0, 8)}`,
    });
    await db.insert(patients).values({
      id: patientId,
      fullName: `Clara Pontual ${runSuffix}`,
      birthDate: "1981-02-14",
      biologicalSex: "FEMALE",
      phone: "71944443333",
      createdBy: secretaryUserId,
    });
  });

  afterAll(async () => {
    await pool.end();
  });

  it("rejects a past appointment with 422 and tells reception its date", async () => {
    const appointmentId = await bookAppointment(new Date("2020-01-15T10:00:00-03:00"));

    const error: unknown = await checkIn(appointmentId).then(
      () => null,
      (rejection: unknown) => rejection,
    );

    expect(error).toMatchObject({
      statusCode: 422,
      code: "APPOINTMENT_NOT_TODAY",
      userMessagePtBr:
        "Este agendamento é para 15/01/2020. Reagende para hoje ou registre um encaixe.",
    });
    const response = mapEncounterRouteError(error);
    expect(response?.status).toBe(422);
    expect(await response?.json()).toMatchObject({
      code: "APPOINTMENT_NOT_TODAY",
      detail: "Este agendamento é para 15/01/2020. Reagende para hoje ou registre um encaixe.",
    });
  });

  it("rejects a future appointment with 422", async () => {
    const appointmentId = await bookAppointment(new Date("2099-06-30T10:00:00-03:00"));

    await expect(checkIn(appointmentId)).rejects.toMatchObject({
      statusCode: 422,
      userMessagePtBr:
        "Este agendamento é para 30/06/2099. Reagende para hoje ou registre um encaixe.",
    });
  });

  it("rejects yesterday's and tomorrow's appointments with 422", async () => {
    const todayAtTen = new Date(`${today}T10:00:00-03:00`).getTime();
    const yesterdayId = await bookAppointment(new Date(todayAtTen - ONE_DAY_MS));
    const tomorrowId = await bookAppointment(new Date(todayAtTen + ONE_DAY_MS));

    await expect(checkIn(yesterdayId)).rejects.toMatchObject({
      statusCode: 422,
      code: "APPOINTMENT_NOT_TODAY",
    });
    await expect(checkIn(tomorrowId)).rejects.toMatchObject({
      statusCode: 422,
      code: "APPOINTMENT_NOT_TODAY",
    });
  });

  it("checks in an appointment at 23:30 today in Bahia, which is already tomorrow in UTC", async () => {
    const lateEvening = new Date(`${today}T23:30:00-03:00`);
    const appointmentId = await bookAppointment(lateEvening);

    const encounter = await checkIn(appointmentId);

    expect(encounter.appointmentId).toBe(appointmentId);
    expect(encounter.status).toBe("WAITING");
  });
});
