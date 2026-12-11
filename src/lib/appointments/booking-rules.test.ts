import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { AppDatabase } from "@/db";
import * as schema from "@/db/schema";
import { patients, professionals, rooms, specialties, users } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { createAppointment, updateAppointment } from "@/lib/appointments/appointment-service";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { createScheduleBlock } from "@/lib/schedules/schedule-blocks-service";
import { configureWorkingHours, MONDAY_TO_FRIDAY } from "@/test/fixtures/working-hours";
import { clinicSessionOptions, legacyClinicScope } from "@/test/test-clinic";
import { LEGACY_CLINIC_ID } from "@/db/clinic-id";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-booking-rules",
};

const DUMMY_HASH =
  "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

const OUTSIDE_WORKING_HOURS_MESSAGE =
  "Fora do horário de atendimento do profissional. Use encaixe para agendar mesmo assim.";

// A week no other suite books into, so clinic-wide blocks elsewhere cannot interfere.
const SUNDAY = "2028-02-06";
const MONDAY = "2028-02-07";
const TUESDAY = "2028-02-08";
const WEDNESDAY = "2028-02-09";
const THURSDAY = "2028-02-10";

function at(date: string, hhmm: string): Date {
  return new Date(`${date}T${hhmm}:00-03:00`);
}

describe("booking rules: encaixe scope and professional working hours (clinica_chang_test)", () => {
  let pool: Pool;
  let db: AppDatabase;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);

  const secretaryUserId = generateUuidV7();
  const doctorAUserId = generateUuidV7();
  const doctorBUserId = generateUuidV7();
  const unconfiguredUserId = generateUuidV7();
  const temporaryUserId = generateUuidV7();
  const doctorAId = generateUuidV7();
  const doctorBId = generateUuidV7();
  const unconfiguredId = generateUuidV7();
  const temporaryId = generateUuidV7();
  const specialtyId = generateUuidV7();
  const roomAId = generateUuidV7();
  const roomBId = generateUuidV7();
  const patientId = generateUuidV7();

  const secretary: AuthActor = {
    userId: secretaryUserId,
    roles: ["SECRETARY"],
    isActive: true,
    professionalId: null,
    councilType: null,
    councilNumber: null,
  };

  function book(params: {
    readonly professionalId?: string;
    readonly roomId?: string;
    readonly start: Date;
    readonly end: Date;
    readonly encaixe?: boolean;
  }) {
    return createAppointment(
      legacyClinicScope(db),
      secretary,
      {
        patientId,
        professionalId: params.professionalId ?? doctorAId,
        specialtyId,
        roomId: params.roomId ?? roomAId,
        scheduledStart: params.start,
        scheduledEnd: params.end,
        ...(params.encaixe === true ? { isWalkIn: true, allowOverlap: true } : {}),
      },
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
        email: `br.sec.${runSuffix}@clinicachang.local`,
        passwordHash: DUMMY_HASH,
        fullName: "Rita Agenda",
      },
      {
        id: doctorAUserId,
        email: `br.doca.${runSuffix}@clinicachang.local`,
        passwordHash: DUMMY_HASH,
        fullName: "Dra. Ana Horário",
      },
      {
        id: doctorBUserId,
        email: `br.docb.${runSuffix}@clinicachang.local`,
        passwordHash: DUMMY_HASH,
        fullName: "Dr. Bruno Sala",
      },
      {
        id: unconfiguredUserId,
        email: `br.docu.${runSuffix}@clinicachang.local`,
        passwordHash: DUMMY_HASH,
        fullName: "Dr. Caio Sem Agenda",
      },
      {
        id: temporaryUserId,
        email: `br.doct.${runSuffix}@clinicachang.local`,
        passwordHash: DUMMY_HASH,
        fullName: "Dra. Tânia Temporária",
      },
    ]);

    await db.insert(rooms).values([
      {
        id: roomAId,
        code: `BRA-${runSuffix.slice(0, 6)}`,
        namePt: `Consultório A ${runSuffix}`,
        roomType: "GENERAL",
      },
      {
        id: roomBId,
        code: `BRB-${runSuffix.slice(0, 6)}`,
        namePt: `Consultório B ${runSuffix}`,
        roomType: "GENERAL",
      },
    ]);

    await db.insert(specialties).values({
      id: specialtyId,
      code: `BR_${runSuffix}`,
      namePt: `Clínica Geral Regras ${runSuffix}`,
      recordDomain: "MEDICAL",
      defaultDurationMin: 30,
    });

    await db.insert(professionals).values(
      [
        { id: doctorAId, userId: doctorAUserId, roomId: roomAId, code: "A" },
        { id: doctorBId, userId: doctorBUserId, roomId: roomBId, code: "B" },
        { id: unconfiguredId, userId: unconfiguredUserId, roomId: roomAId, code: "U" },
        { id: temporaryId, userId: temporaryUserId, roomId: roomBId, code: "T" },
      ].map((prof) => ({
        id: prof.id,
        userId: prof.userId,
        councilType: "CRM" as const,
        councilNumber: `BR${prof.code}${runSuffix.slice(0, 7)}`,
        councilUf: "BA",
        cboCode: "225125",
        defaultRoomId: prof.roomId,
        signatureTitlePt: `Profissional ${prof.code} — CRM-BA`,
      })),
    );

    await db.insert(patients).values({
      id: patientId,
      fullName: `Paciente Regras ${runSuffix}`,
      birthDate: "1980-01-15",
      biologicalSex: "FEMALE",
      phone: "71944443333",
      createdBy: secretaryUserId,
    });

    // Doctors A and B work Monday to Friday, 08:00–12:00 and 14:00–18:00. The third has no hours.
    await configureWorkingHours(
      db,
      [doctorAId, doctorBId],
      [
        { days: MONDAY_TO_FRIDAY, startTime: "08:00", endTime: "12:00" },
        { days: MONDAY_TO_FRIDAY, startTime: "14:00", endTime: "18:00" },
      ],
    );

    // A locum whose hours are only in force from Tuesday to Wednesday.
    await configureWorkingHours(
      db,
      [temporaryId],
      [
        {
          days: MONDAY_TO_FRIDAY,
          startTime: "08:00",
          endTime: "18:00",
          validFrom: TUESDAY,
          validUntil: WEDNESDAY,
        },
      ],
    );

    await createScheduleBlock(
      legacyClinicScope(db),
      secretary,
      {
        professionalId: doctorAId,
        startDate: WEDNESDAY,
        endDate: WEDNESDAY,
        blockType: "HOLIDAY",
        reason: "Feriado de teste",
      },
      CLIENT_META,
    );
  });

  afterAll(async () => {
    await pool.end();
  });

  describe("encaixe (allowOverlap)", () => {
    it("is refused on a holiday", async () => {
      await expect(
        book({ start: at(WEDNESDAY, "09:00"), end: at(WEDNESDAY, "09:30"), encaixe: true }),
      ).rejects.toMatchObject({
        statusCode: 422,
        userMessagePtBr: "Horário bloqueado na agenda: Feriado de teste.",
      });
    });

    it("is refused in a room another professional already occupies", async () => {
      await book({
        professionalId: doctorBId,
        roomId: roomBId,
        start: at(MONDAY, "15:00"),
        end: at(MONDAY, "15:30"),
      });

      await expect(
        book({
          roomId: roomBId,
          start: at(MONDAY, "15:00"),
          end: at(MONDAY, "15:30"),
          encaixe: true,
        }),
      ).rejects.toMatchObject({
        statusCode: 422,
        userMessagePtBr: "O consultório já está reservado neste horário. Escolha outra sala.",
      });
    });

    it("may overlap another appointment of the same professional", async () => {
      await book({ start: at(MONDAY, "09:00"), end: at(MONDAY, "09:30") });

      const encaixe = await book({
        start: at(MONDAY, "09:15"),
        end: at(MONDAY, "09:45"),
        encaixe: true,
      });

      expect(encaixe.status).toBe("SCHEDULED");
      expect(encaixe.appointmentType).toBe("WALK_IN");
    });

    it("may fall outside the professional's working hours", async () => {
      const lunch = await book({
        start: at(MONDAY, "12:30"),
        end: at(MONDAY, "13:00"),
        encaixe: true,
      });
      const sunday = await book({
        start: at(SUNDAY, "10:00"),
        end: at(SUNDAY, "10:30"),
        encaixe: true,
      });

      expect(lunch.status).toBe("SCHEDULED");
      expect(sunday.status).toBe("SCHEDULED");
    });
  });

  describe("working hours for a regular booking", () => {
    const outsideWorkingHours = { statusCode: 422, userMessagePtBr: OUTSIDE_WORKING_HOURS_MESSAGE };

    it("refuses a Sunday for a professional who works Monday to Friday", async () => {
      await expect(
        book({ start: at(SUNDAY, "09:00"), end: at(SUNDAY, "09:30") }),
      ).rejects.toMatchObject(outsideWorkingHours);
    });

    it("refuses a slot that only partly falls inside a working window", async () => {
      await expect(
        book({ start: at(TUESDAY, "11:45"), end: at(TUESDAY, "12:15") }),
      ).rejects.toMatchObject(outsideWorkingHours);
    });

    it("accepts a slot that ends exactly when the working window closes", async () => {
      const lastSlot = await book({ start: at(TUESDAY, "17:30"), end: at(TUESDAY, "18:00") });

      expect(lastSlot.status).toBe("SCHEDULED");
    });

    it("refuses any slot for a professional without configured hours", async () => {
      await expect(
        book({
          professionalId: unconfiguredId,
          start: at(TUESDAY, "10:00"),
          end: at(TUESDAY, "10:30"),
        }),
      ).rejects.toMatchObject(outsideWorkingHours);
    });

    it("refuses rescheduling outside working hours unless it becomes an encaixe", async () => {
      const appointment = await book({ start: at(TUESDAY, "08:00"), end: at(TUESDAY, "08:30") });
      const evening = { scheduledStart: at(TUESDAY, "19:00"), scheduledEnd: at(TUESDAY, "19:30") };

      await expect(
        updateAppointment(legacyClinicScope(db), secretary, appointment.id, evening, CLIENT_META),
      ).rejects.toMatchObject(outsideWorkingHours);

      const moved = await updateAppointment(
        legacyClinicScope(db),
        secretary,
        appointment.id,
        { ...evening, allowOverlap: true },
        CLIENT_META,
      );
      expect(moved.scheduledStart).toEqual(evening.scheduledStart);
    });

    it("refuses rescheduling an encaixe onto a holiday", async () => {
      const appointment = await book({ start: at(TUESDAY, "09:00"), end: at(TUESDAY, "09:30") });

      await expect(
        updateAppointment(
          legacyClinicScope(db),
          secretary,
          appointment.id,
          {
            scheduledStart: at(WEDNESDAY, "09:00"),
            scheduledEnd: at(WEDNESDAY, "09:30"),
            allowOverlap: true,
          },
          CLIENT_META,
        ),
      ).rejects.toMatchObject({
        statusCode: 422,
        userMessagePtBr: "Horário bloqueado na agenda: Feriado de teste.",
      });
    });
  });

  describe("validity period of the working hours", () => {
    const outsideWorkingHours = { statusCode: 422, userMessagePtBr: OUTSIDE_WORKING_HOURS_MESSAGE };

    function bookLocum(date: string, hhmm: string) {
      const start = at(date, hhmm);
      return book({
        professionalId: temporaryId,
        roomId: roomBId,
        start,
        end: new Date(start.getTime() + 30 * 60_000),
      });
    }

    it("refuses a booking before the hours come into force", async () => {
      await expect(bookLocum(MONDAY, "10:00")).rejects.toMatchObject(outsideWorkingHours);
    });

    it("refuses a booking after the hours expire", async () => {
      await expect(bookLocum(THURSDAY, "10:00")).rejects.toMatchObject(outsideWorkingHours);
    });

    it("accepts bookings on the first and the last day the hours are in force", async () => {
      const first = await bookLocum(TUESDAY, "10:00");
      const last = await bookLocum(WEDNESDAY, "10:00");

      expect(first.status).toBe("SCHEDULED");
      expect(last.status).toBe("SCHEDULED");
    });

    it("refuses rescheduling onto a day the hours are no longer in force", async () => {
      const appointment = await bookLocum(TUESDAY, "15:00");

      await expect(
        updateAppointment(
          legacyClinicScope(db),
          secretary,
          appointment.id,
          { scheduledStart: at(THURSDAY, "15:00"), scheduledEnd: at(THURSDAY, "15:30") },
          CLIENT_META,
        ),
      ).rejects.toMatchObject(outsideWorkingHours);
    });
  });
});
