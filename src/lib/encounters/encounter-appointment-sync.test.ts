import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { AppDatabase } from "@/db";
import * as schema from "@/db/schema";
import { patients, professionals, rooms, specialties, users } from "@/db/schema";
import type { AppointmentStatus, EncounterStatus } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { createTenantScope, LEGACY_CLINIC_ID } from "@/db/tenant-scope";
import { listAuditLogs } from "@/lib/admin/audit-console-service";
import {
  createAppointment,
  InvalidAppointmentTransitionError,
  listAppointments,
  updateAppointment,
} from "@/lib/appointments/appointment-service";
import { formatDateInClinicTimezone } from "@/lib/appointments/appointment-schemas";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { signMinimalClinicalRecord } from "@/test/clinical-record-fixtures";
import { configureWorkingHours } from "@/test/fixtures/working-hours";
import { checkInEncounter, transitionEncounter } from "./encounter-service";
import { clinicSessionOptions, legacyClinicScope } from "@/test/test-clinic";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-encounter-appointment-sync",
};

const DUMMY_HASH =
  "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

describe("encounter closure keeps the appointment in sync (clinica_chang_test)", () => {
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
  const otherPatientId = generateUuidV7();

  const secretaryActor: AuthActor = {
    userId: secretaryUserId,
    roles: ["SECRETARY"],
    isActive: true,
    professionalId: null,
    councilType: null,
    councilNumber: null,
  };

  const doctorActor: AuthActor = {
    userId: doctorUserId,
    roles: ["DOCTOR"],
    isActive: true,
    professionalId,
    councilType: "CRM",
    councilNumber: `SY${runSuffix.slice(0, 8)}`,
    councilActive: true,
  };

  const adminActor: AuthActor = {
    userId: secretaryUserId,
    roles: ["ADMIN"],
    isActive: true,
    professionalId: null,
    councilType: null,
    councilNumber: null,
  };

  /** A slot of today's clinic day, in America/Bahia. */
  function todaySlot(hour: number): { readonly start: Date; readonly end: Date } {
    const hh = String(hour).padStart(2, "0");
    return {
      start: new Date(`${today}T${hh}:00:00-03:00`),
      end: new Date(`${today}T${hh}:30:00-03:00`),
    };
  }

  async function appointmentStatusOf(
    appointmentId: string,
  ): Promise<AppointmentStatus | undefined> {
    const items = await listAppointments(legacyClinicScope(db), secretaryActor, {
      date: today,
      professionalId,
    });
    return items.find((item) => item.id === appointmentId)?.status;
  }

  /** Books an appointment in today's slot, checks the patient in and closes the encounter. */
  async function bookCheckInAndClose(
    hour: number,
    closingStatus: Extract<EncounterStatus, "CANCELLED" | "NO_SHOW">,
  ): Promise<{ readonly appointmentId: string }> {
    const slot = todaySlot(hour);
    const appointment = await createAppointment(
      legacyClinicScope(db),
      secretaryActor,
      {
        patientId,
        professionalId,
        specialtyId,
        roomId,
        scheduledStart: slot.start,
        scheduledEnd: slot.end,
      },
      CLIENT_META,
    );

    const checkedIn = await checkInEncounter(
      legacyClinicScope(db),
      secretaryActor,
      { appointmentId: appointment.id, priorityLevel: "NORMAL" },
      CLIENT_META,
    );

    await transitionEncounter(
      legacyClinicScope(db),
      secretaryActor,
      checkedIn.id,
      { targetStatus: closingStatus, version: checkedIn.version },
      CLIENT_META,
    );

    return { appointmentId: appointment.id };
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
        email: `sync.sec.${runSuffix}@clinicachang.local`,
        passwordHash: DUMMY_HASH,
        fullName: "Rita Recepção",
      },
      {
        id: doctorUserId,
        email: `sync.doc.${runSuffix}@clinicachang.local`,
        passwordHash: DUMMY_HASH,
        fullName: "Dr. Paulo Sincronia",
      },
    ]);

    await db.insert(rooms).values({
      id: roomId,
      code: `SY-${runSuffix.slice(0, 6)}`,
      namePt: `Consultório Sync ${runSuffix}`,
      roomType: "GENERAL",
    });

    await db.insert(specialties).values({
      id: specialtyId,
      code: `SY_${runSuffix}`,
      namePt: `Clínica Geral Sync ${runSuffix}`,
      recordDomain: "MEDICAL",
      payloadSchemaKey: "general_medicine_v1",
      defaultDurationMin: 30,
    });

    await db.insert(professionals).values({
      id: professionalId,
      userId: doctorUserId,
      councilType: "CRM",
      councilNumber: `SY${runSuffix.slice(0, 8)}`,
      councilUf: "BA",
      cboCode: "225125",
      defaultRoomId: roomId,
      signatureTitlePt: `Dr. Paulo Sincronia — CRM-BA SY${runSuffix.slice(0, 8)}`,
    });

    await configureWorkingHours(db, [professionalId]);

    await db.insert(patients).values([
      {
        id: patientId,
        fullName: `Antônio Faltoso ${runSuffix}`,
        birthDate: "1970-05-12",
        biologicalSex: "MALE",
        phone: "71966665555",
        createdBy: secretaryUserId,
      },
      {
        id: otherPatientId,
        fullName: `Beatriz Reagendada ${runSuffix}`,
        birthDate: "1988-11-03",
        biologicalSex: "FEMALE",
        phone: "71955554444",
        createdBy: secretaryUserId,
      },
    ]);
  });

  afterAll(async () => {
    await pool.end();
  });

  it("marking an encounter NO_SHOW moves its appointment to NO_SHOW and frees the slot without encaixe", async () => {
    const startedAt = new Date();
    const { appointmentId } = await bookCheckInAndClose(9, "NO_SHOW");

    expect(await appointmentStatusOf(appointmentId)).toBe("NO_SHOW");

    const slot = todaySlot(9);
    const rebooked = await createAppointment(
      legacyClinicScope(db),
      secretaryActor,
      {
        patientId: otherPatientId,
        professionalId,
        specialtyId,
        roomId,
        scheduledStart: slot.start,
        scheduledEnd: slot.end,
      },
      CLIENT_META,
    );
    expect(rebooked.status).toBe("SCHEDULED");

    const audit = await listAuditLogs(createTenantScope(LEGACY_CLINIC_ID, db), adminActor, {
      action: "APPOINTMENT_STATUS_CHANGE",
      resourceType: "appointment",
      from: startedAt,
      limit: 200,
    });
    const syncEntry = audit.items.find((item) => item.resourceId === appointmentId);
    expect(syncEntry?.metadata).toMatchObject({
      source: "ENCOUNTER_SYNC",
      previousStatus: "CHECKED_IN",
      nextStatus: "NO_SHOW",
    });
  });

  it("cancelling an encounter moves its appointment to CANCELLED and frees the slot without encaixe", async () => {
    const startedAt = new Date();
    const { appointmentId } = await bookCheckInAndClose(10, "CANCELLED");

    expect(await appointmentStatusOf(appointmentId)).toBe("CANCELLED");

    const slot = todaySlot(10);
    const rebooked = await createAppointment(
      legacyClinicScope(db),
      secretaryActor,
      {
        patientId: otherPatientId,
        professionalId,
        specialtyId,
        roomId,
        scheduledStart: slot.start,
        scheduledEnd: slot.end,
      },
      CLIENT_META,
    );
    expect(rebooked.status).toBe("SCHEDULED");

    const audit = await listAuditLogs(createTenantScope(LEGACY_CLINIC_ID, db), adminActor, {
      action: "APPOINTMENT_STATUS_CHANGE",
      resourceType: "appointment",
      from: startedAt,
      limit: 200,
    });
    const syncEntry = audit.items.find((item) => item.resourceId === appointmentId);
    expect(syncEntry?.metadata).toMatchObject({
      source: "ENCOUNTER_SYNC",
      previousStatus: "CHECKED_IN",
      nextStatus: "CANCELLED",
    });
  });

  it("keeps a CHECKED_IN appointment locked against manual status changes from the appointments API", async () => {
    const slot = todaySlot(11);
    const appointment = await createAppointment(
      legacyClinicScope(db),
      secretaryActor,
      {
        patientId,
        professionalId,
        specialtyId,
        roomId,
        scheduledStart: slot.start,
        scheduledEnd: slot.end,
      },
      CLIENT_META,
    );
    await checkInEncounter(
      legacyClinicScope(db),
      secretaryActor,
      { appointmentId: appointment.id, priorityLevel: "NORMAL" },
      CLIENT_META,
    );

    for (const status of ["CANCELLED", "NO_SHOW"] as const) {
      await expect(
        updateAppointment(
          legacyClinicScope(db),
          secretaryActor,
          appointment.id,
          { status },
          CLIENT_META,
        ),
      ).rejects.toBeInstanceOf(InvalidAppointmentTransitionError);
    }
    expect(await appointmentStatusOf(appointment.id)).toBe("CHECKED_IN");
  });

  it("finishing an encounter still completes its appointment, audited as an encounter sync", async () => {
    const startedAt = new Date();
    const slot = todaySlot(13);
    const appointment = await createAppointment(
      legacyClinicScope(db),
      secretaryActor,
      {
        patientId,
        professionalId,
        specialtyId,
        roomId,
        scheduledStart: slot.start,
        scheduledEnd: slot.end,
      },
      CLIENT_META,
    );
    const checkedIn = await checkInEncounter(
      legacyClinicScope(db),
      secretaryActor,
      { appointmentId: appointment.id, priorityLevel: "NORMAL" },
      CLIENT_META,
    );
    let encounter = checkedIn;
    for (const targetStatus of ["CALLED", "IN_PROGRESS", "FINISHED"] as const) {
      if (targetStatus === "FINISHED") {
        await signMinimalClinicalRecord(legacyClinicScope(db), doctorActor, encounter.id);
      }
      encounter = await transitionEncounter(
        legacyClinicScope(db),
        secretaryActor,
        encounter.id,
        { targetStatus, version: encounter.version },
        CLIENT_META,
      );
    }

    expect(await appointmentStatusOf(appointment.id)).toBe("COMPLETED");
    const audit = await listAuditLogs(createTenantScope(LEGACY_CLINIC_ID, db), adminActor, {
      action: "APPOINTMENT_STATUS_CHANGE",
      resourceType: "appointment",
      from: startedAt,
      limit: 200,
    });
    expect(audit.items.find((item) => item.resourceId === appointment.id)?.metadata).toMatchObject({
      source: "ENCOUNTER_SYNC",
      nextStatus: "COMPLETED",
    });
  });
});
