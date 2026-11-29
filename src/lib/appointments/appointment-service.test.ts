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
  internalReferrals,
  patients,
  professionals,
  professionalSpecialties,
  rooms,
  specialties,
  users,
} from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import {
  AppointmentNotFoundError,
  createAppointment,
  getClinicCatalog,
  InvalidAppointmentTransitionError,
  listAppointments,
  ScheduleConflictError,
  updateAppointment,
} from "@/lib/appointments/appointment-service";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";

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

describe("Clinic Catalog & Appointments Service (Integration)", () => {
  let pool: Pool;
  let db: AppDatabase;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-12);
  const createdAppointmentIds: string[] = [];
  const createdReferralIds: string[] = [];

  let secretaryUserId: string;
  let adminUserId: string;
  let doctor1UserId: string;
  let doctor2UserId: string;
  let psychologistUserId: string;
  let inactiveDoctorUserId: string;

  let doctor1ProfId: string;
  let doctor2ProfId: string;
  let inactiveProfId: string;

  let activeSpecialtyId: string;
  let inactiveSpecialtyId: string;
  let activeRoom1Id: string;
  let activeRoom2Id: string;
  let inactiveRoomId: string;

  let patientWithSocialNameId: string;
  let patientLegalNameOnlyId: string;

  let secretaryActor: AuthActor;
  let adminActor: AuthActor;
  let doctor1Actor: AuthActor;
  let psychologistActor: AuthActor;
  let inactiveActor: AuthActor;

  const clientMeta = {
    ipAddress: "127.0.0.1",
    userAgent: "vitest-appointment-suite/1.0",
  } as const;

  beforeAll(async () => {
    pool = new Pool({
      connectionString: resolveTestDatabaseUrl(),
    });
    db = drizzle(pool, { schema });

    secretaryUserId = generateUuidV7();
    adminUserId = generateUuidV7();
    doctor1UserId = generateUuidV7();
    doctor2UserId = generateUuidV7();
    psychologistUserId = generateUuidV7();
    inactiveDoctorUserId = generateUuidV7();

    doctor1ProfId = generateUuidV7();
    doctor2ProfId = generateUuidV7();
    inactiveProfId = generateUuidV7();

    activeSpecialtyId = generateUuidV7();
    inactiveSpecialtyId = generateUuidV7();
    activeRoom1Id = generateUuidV7();
    activeRoom2Id = generateUuidV7();
    inactiveRoomId = generateUuidV7();

    patientWithSocialNameId = generateUuidV7();
    patientLegalNameOnlyId = generateUuidV7();

    await db.insert(users).values([
      {
        id: secretaryUserId,
        email: `sec-appt-${runSuffix}@clinicachang.local`,
        passwordHash: "scrypt$test$hash",
        fullName: `Secretária Teste ${runSuffix}`,
        isActive: true,
      },
      {
        id: adminUserId,
        email: `adm-appt-${runSuffix}@clinicachang.local`,
        passwordHash: "scrypt$test$hash",
        fullName: `Admin Teste ${runSuffix}`,
        isActive: true,
      },
      {
        id: doctor1UserId,
        email: `doc1-appt-${runSuffix}@clinicachang.local`,
        passwordHash: "scrypt$test$hash",
        fullName: `Dra. Helena Chang ${runSuffix}`,
        isActive: true,
      },
      {
        id: doctor2UserId,
        email: `doc2-appt-${runSuffix}@clinicachang.local`,
        passwordHash: "scrypt$test$hash",
        fullName: `Dr. Marcos Silva ${runSuffix}`,
        isActive: true,
      },
      {
        id: psychologistUserId,
        email: `psy-appt-${runSuffix}@clinicachang.local`,
        passwordHash: "scrypt$test$hash",
        fullName: `Psi. Camila Rocha ${runSuffix}`,
        isActive: true,
      },
      {
        id: inactiveDoctorUserId,
        email: `doc-inactive-${runSuffix}@clinicachang.local`,
        passwordHash: "scrypt$test$hash",
        fullName: `Dr. Inativo ${runSuffix}`,
        isActive: true,
      },
    ]);

    await db.insert(specialties).values([
      {
        id: activeSpecialtyId,
        code: `APPT_SPEC_${runSuffix}`,
        namePt: `Clínica Geral Teste ${runSuffix}`,
        recordDomain: "MEDICAL",
        defaultDurationMin: 30,
        isActive: true,
      },
      {
        id: inactiveSpecialtyId,
        code: `APPT_SPEC_OFF_${runSuffix}`,
        namePt: `Especialidade Inativa ${runSuffix}`,
        recordDomain: "MEDICAL",
        defaultDurationMin: 30,
        isActive: false,
      },
    ]);

    await db.insert(rooms).values([
      {
        id: activeRoom1Id,
        code: `RM1-${runSuffix.slice(-6)}`,
        namePt: `Consultório Agenda 1 ${runSuffix}`,
        roomType: "GENERAL",
        isActive: true,
      },
      {
        id: activeRoom2Id,
        code: `RM2-${runSuffix.slice(-6)}`,
        namePt: `Consultório Agenda 2 ${runSuffix}`,
        roomType: "GENERAL",
        isActive: true,
      },
      {
        id: inactiveRoomId,
        code: `RMO-${runSuffix.slice(-6)}`,
        namePt: `Sala Inativa ${runSuffix}`,
        roomType: "GENERAL",
        isActive: false,
      },
    ]);

    await db.insert(professionals).values([
      {
        id: doctor1ProfId,
        userId: doctor1UserId,
        councilType: "CRM",
        councilNumber: `A1${runSuffix.slice(-6)}`,
        councilUf: "BA",
        cboCode: "225125",
        defaultRoomId: activeRoom1Id,
        signatureTitlePt: `Dra. Helena Chang ${runSuffix} - CRM-BA`,
        isActive: true,
      },
      {
        id: doctor2ProfId,
        userId: doctor2UserId,
        councilType: "CRM",
        councilNumber: `A2${runSuffix.slice(-6)}`,
        councilUf: "BA",
        cboCode: "225125",
        defaultRoomId: activeRoom2Id,
        signatureTitlePt: `Dr. Marcos Silva ${runSuffix} - CRM-BA`,
        isActive: true,
      },
      {
        id: inactiveProfId,
        userId: inactiveDoctorUserId,
        councilType: "CRM",
        councilNumber: `AI${runSuffix.slice(-6)}`,
        councilUf: "BA",
        cboCode: "225125",
        defaultRoomId: null,
        signatureTitlePt: `Dr. Inativo ${runSuffix}`,
        isActive: false,
      },
    ]);

    await db.insert(professionalSpecialties).values([
      {
        professionalId: doctor1ProfId,
        specialtyId: activeSpecialtyId,
        isPrimary: true,
      },
      {
        professionalId: doctor1ProfId,
        specialtyId: inactiveSpecialtyId,
        isPrimary: false,
      },
      {
        professionalId: doctor2ProfId,
        specialtyId: activeSpecialtyId,
        isPrimary: true,
      },
    ]);

    await db.insert(patients).values([
      {
        id: patientWithSocialNameId,
        fullName: `João Legal ${runSuffix}`,
        socialName: `Joana Social ${runSuffix}`,
        birthDate: "1990-05-15",
        biologicalSex: "MALE",
        phone: "71999990001",
        createdBy: secretaryUserId,
      },
      {
        id: patientLegalNameOnlyId,
        fullName: `Maria Oliveira ${runSuffix}`,
        socialName: null,
        birthDate: "1985-10-20",
        biologicalSex: "FEMALE",
        phone: "71999990002",
        createdBy: secretaryUserId,
      },
    ]);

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

    doctor1Actor = {
      userId: doctor1UserId,
      roles: ["DOCTOR"],
      activeRole: "DOCTOR",
      isActive: true,
      professionalId: doctor1ProfId,
      councilType: "CRM",
      councilNumber: `A1${runSuffix.slice(-6)}`,
      councilActive: true,
    };

    psychologistActor = {
      userId: psychologistUserId,
      roles: ["PSYCHOLOGIST"],
      activeRole: "PSYCHOLOGIST",
      isActive: true,
      professionalId: generateUuidV7(),
      councilType: "CRP",
      councilNumber: "03/99999",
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
    if (createdReferralIds.length > 0) {
      await db
        .delete(internalReferrals)
        .where(inArray(internalReferrals.id, createdReferralIds));
    }
    if (createdAppointmentIds.length > 0) {
      await db
        .delete(appointments)
        .where(inArray(appointments.id, createdAppointmentIds));
    }
    await pool.end();
  });

  describe("getClinicCatalog", () => {
    it("returns active specialties, active rooms, and active professionals with linked specialty IDs", async () => {
      const catalog = await getClinicCatalog(secretaryActor, db);

      expect(catalog.specialties.some((s) => s.id === activeSpecialtyId)).toBe(true);
      expect(catalog.specialties.some((s) => s.id === inactiveSpecialtyId)).toBe(false);

      expect(catalog.rooms.some((r) => r.id === activeRoom1Id)).toBe(true);
      expect(catalog.rooms.some((r) => r.id === inactiveRoomId)).toBe(false);

      const doc1 = catalog.professionals.find((p) => p.id === doctor1ProfId);
      expect(doc1).toBeDefined();
      expect(doc1?.displayName).toBe(`Dra. Helena Chang ${runSuffix}`);
      expect(doc1?.councilType).toBe("CRM");
      expect(doc1?.councilNumber).toBe(`A1${runSuffix.slice(-6)}`);
      expect(doc1?.specialtyIds).toEqual([activeSpecialtyId]);

      expect(catalog.professionals.some((p) => p.id === inactiveProfId)).toBe(false);
    });

    it("rejects inactive actors with AuthorizationError (403)", async () => {
      await expect(getClinicCatalog(inactiveActor, db)).rejects.toBeInstanceOf(
        AuthorizationError,
      );
    });
  });

  describe("createAppointment & listAppointments", () => {
    it("creates a regular appointment, records an atomic audit log, and joins display names", async () => {
      const created = await createAppointment(
        secretaryActor,
        {
          patientId: patientWithSocialNameId,
          professionalId: doctor1ProfId,
          specialtyId: activeSpecialtyId,
          roomId: activeRoom1Id,
          scheduledStart: "2027-03-10T09:00:00-03:00",
          scheduledEnd: "2027-03-10T09:30:00-03:00",
          notes: "Confirmar documento com foto na recepção",
        },
        clientMeta,
        db,
      );
      createdAppointmentIds.push(created.id);

      expect(created.status).toBe("SCHEDULED");
      expect(created.appointmentType).toBe("FIRST_VISIT");
      expect(created.notesReception).toBe("Confirmar documento com foto na recepção");

      const [auditRow] = await db
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.resourceType, "appointment"),
            eq(auditLogs.resourceId, created.id),
            eq(auditLogs.action, "APPOINTMENT_CREATE"),
          ),
        );

      expect(auditRow).toBeDefined();
      expect(auditRow?.actorId).toBe(secretaryUserId);
      expect(auditRow?.patientId).toBe(patientWithSocialNameId);

      const listed = await listAppointments(
        secretaryActor,
        { date: "2027-03-10", professionalId: doctor1ProfId },
        db,
      );

      const match = listed.find((item) => item.id === created.id);
      expect(match).toBeDefined();
      expect(match?.patientDisplayName).toBe(`Joana Social ${runSuffix}`);
      expect(match?.professionalName).toBe(`Dra. Helena Chang ${runSuffix}`);
      expect(match?.specialtyName).toBe(`Clínica Geral Teste ${runSuffix}`);
      expect(match?.roomName).toBe(`Consultório Agenda 1 ${runSuffix}`);
      expect(match?.isWalkIn).toBe(false);
    });

    it("falls back to fullName when patient has no socialName and allows optional roomId", async () => {
      const created = await createAppointment(
        adminActor,
        {
          patientId: patientLegalNameOnlyId,
          professionalId: doctor2ProfId,
          specialtyId: activeSpecialtyId,
          scheduledStart: "2027-03-10T10:00:00-03:00",
          scheduledEnd: "2027-03-10T10:30:00-03:00",
        },
        clientMeta,
        db,
      );
      createdAppointmentIds.push(created.id);

      const listed = await listAppointments(
        adminActor,
        { date: "2027-03-10", professionalId: doctor2ProfId },
        db,
      );
      const match = listed.find((item) => item.id === created.id);
      expect(match?.patientDisplayName).toBe(`Maria Oliveira ${runSuffix}`);
      expect(match?.roomId).toBeNull();
      expect(match?.roomName).toBeNull();
    });

    it("rejects scheduledEnd <= scheduledStart with ZodError", async () => {
      await expect(
        createAppointment(
          secretaryActor,
          {
            patientId: patientLegalNameOnlyId,
            professionalId: doctor1ProfId,
            specialtyId: activeSpecialtyId,
            scheduledStart: "2027-03-11T10:00:00-03:00",
            scheduledEnd: "2027-03-11T10:00:00-03:00",
          },
          clientMeta,
          db,
        ),
      ).rejects.toBeInstanceOf(ZodError);
    });
  });

  describe("overlap detection & encaixe override", () => {
    it("throws ScheduleConflictError (409) on overlapping slot and allows override with allowOverlap (encaixe)", async () => {
      const first = await createAppointment(
        secretaryActor,
        {
          patientId: patientWithSocialNameId,
          professionalId: doctor1ProfId,
          specialtyId: activeSpecialtyId,
          roomId: activeRoom1Id,
          scheduledStart: "2027-03-12T14:00:00-03:00",
          scheduledEnd: "2027-03-12T14:30:00-03:00",
        },
        clientMeta,
        db,
      );
      createdAppointmentIds.push(first.id);

      // Overlapping by 15 minutes without allowOverlap -> 409 ScheduleConflictError
      let caughtError: unknown;
      try {
        await createAppointment(
          secretaryActor,
          {
            patientId: patientLegalNameOnlyId,
            professionalId: doctor1ProfId,
            specialtyId: activeSpecialtyId,
            roomId: activeRoom1Id,
            scheduledStart: "2027-03-12T14:15:00-03:00",
            scheduledEnd: "2027-03-12T14:45:00-03:00",
          },
          clientMeta,
          db,
        );
      } catch (error: unknown) {
        caughtError = error;
      }

      expect(caughtError).toBeInstanceOf(ScheduleConflictError);
      if (caughtError instanceof ScheduleConflictError) {
        expect(caughtError.statusCode).toBe(409);
        expect(caughtError.conflictingAppointmentId).toBe(first.id);
      }

      // Back-to-back slot (14:30-15:00) does NOT conflict
      const adjacent = await createAppointment(
        secretaryActor,
        {
          patientId: patientLegalNameOnlyId,
          professionalId: doctor1ProfId,
          specialtyId: activeSpecialtyId,
          scheduledStart: "2027-03-12T14:30:00-03:00",
          scheduledEnd: "2027-03-12T15:00:00-03:00",
        },
        clientMeta,
        db,
      );
      createdAppointmentIds.push(adjacent.id);

      // Overlapping encaixe with allowOverlap: true succeeds
      const encaixe = await createAppointment(
        secretaryActor,
        {
          patientId: patientLegalNameOnlyId,
          professionalId: doctor1ProfId,
          specialtyId: activeSpecialtyId,
          roomId: activeRoom1Id,
          scheduledStart: "2027-03-12T14:15:00-03:00",
          scheduledEnd: "2027-03-12T14:30:00-03:00",
          isWalkIn: true,
          allowOverlap: true,
          notes: "Encaixe autorizado pela recepção",
        },
        clientMeta,
        db,
      );
      createdAppointmentIds.push(encaixe.id);

      expect(encaixe.appointmentType).toBe("WALK_IN");
    });
  });

  describe("updateAppointment (status transitions, rescheduling, cancellation)", () => {
    it("confirms, reschedules, cancels with audit trail, and blocks invalid transitions", async () => {
      const appt = await createAppointment(
        secretaryActor,
        {
          patientId: patientWithSocialNameId,
          professionalId: doctor2ProfId,
          specialtyId: activeSpecialtyId,
          roomId: activeRoom1Id,
          scheduledStart: "2027-03-15T08:00:00-03:00",
          scheduledEnd: "2027-03-15T08:30:00-03:00",
        },
        clientMeta,
        db,
      );
      createdAppointmentIds.push(appt.id);

      // Confirm appointment
      const confirmed = await updateAppointment(
        secretaryActor,
        appt.id,
        { status: "CONFIRMED" },
        clientMeta,
        db,
      );
      expect(confirmed.status).toBe("CONFIRMED");
      expect(confirmed.version).toBe(2);

      // Reschedule and switch room
      const rescheduled = await updateAppointment(
        secretaryActor,
        appt.id,
        {
          scheduledStart: "2027-03-15T09:00:00-03:00",
          scheduledEnd: "2027-03-15T09:30:00-03:00",
          roomId: activeRoom2Id,
          notes: "Paciente solicitou remarcação para 09h",
        },
        clientMeta,
        db,
      );
      expect(rescheduled.roomId).toBe(activeRoom2Id);
      expect(rescheduled.version).toBe(3);

      // Cancel appointment
      const cancelled = await updateAppointment(
        secretaryActor,
        appt.id,
        {
          status: "CANCELLED",
          cancellationReason: "Imprevisto pessoal do paciente",
        },
        clientMeta,
        db,
      );
      expect(cancelled.status).toBe("CANCELLED");
      expect(cancelled.cancellationReason).toBe("Imprevisto pessoal do paciente");
      expect(cancelled.version).toBe(4);

      // Cancelled slot is now free for a new appointment without allowOverlap
      const rebooked = await createAppointment(
        secretaryActor,
        {
          patientId: patientLegalNameOnlyId,
          professionalId: doctor2ProfId,
          specialtyId: activeSpecialtyId,
          roomId: activeRoom2Id,
          scheduledStart: "2027-03-15T09:00:00-03:00",
          scheduledEnd: "2027-03-15T09:30:00-03:00",
        },
        clientMeta,
        db,
      );
      createdAppointmentIds.push(rebooked.id);

      // Transition from terminal CANCELLED state is blocked (409)
      await expect(
        updateAppointment(
          secretaryActor,
          appt.id,
          { status: "CONFIRMED" },
          clientMeta,
          db,
        ),
      ).rejects.toBeInstanceOf(InvalidAppointmentTransitionError);

      // Verify audit logs recorded for status changes and updates
      const auditRows = await db
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.resourceType, "appointment"),
            eq(auditLogs.resourceId, appt.id),
          ),
        );
      const actions = auditRows.map((row) => row.action);
      expect(actions).toContain("APPOINTMENT_CREATE");
      expect(actions).toContain("APPOINTMENT_STATUS_CHANGE");
      expect(actions).toContain("APPOINTMENT_UPDATE");
    });

    it("throws AppointmentNotFoundError (404) for unknown appointment ID", async () => {
      await expect(
        updateAppointment(
          secretaryActor,
          generateUuidV7(),
          { status: "NO_SHOW" },
          clientMeta,
          db,
        ),
      ).rejects.toBeInstanceOf(AppointmentNotFoundError);
    });
  });

  describe("RBAC enforcement & direct clinician booking with atomic referral resolution", () => {
    it("allows DOCTOR and PSYCHOLOGIST to create return appointments and atomically resolves PENDING referralId to SCHEDULED, while denying updates (403)", async () => {
      const referralId = generateUuidV7();
      await db.insert(internalReferrals).values({
        id: referralId,
        patientId: patientWithSocialNameId,
        sourceEncounterId: null,
        fromProfessionalId: doctor1ProfId,
        targetSpecialtyId: activeSpecialtyId,
        targetProfessionalId: doctor1ProfId,
        kind: "RETURN_SUGGESTION",
        urgency: "SCHEDULED",
        suggestedDays: 30,
        notes: "Retorno em 30 dias com exames",
        status: "PENDING",
      });
      createdReferralIds.push(referralId);

      // DOCTOR can directly book a return appointment and atomically resolve the pending referral
      const doctorBooking = await createAppointment(
        doctor1Actor,
        {
          patientId: patientWithSocialNameId,
          professionalId: doctor1ProfId,
          specialtyId: activeSpecialtyId,
          roomId: activeRoom1Id,
          scheduledStart: "2027-03-16T10:00:00-03:00",
          scheduledEnd: "2027-03-16T10:30:00-03:00",
          appointmentType: "FOLLOW_UP",
          referralId,
        },
        clientMeta,
        db,
      );
      createdAppointmentIds.push(doctorBooking.id);
      expect(doctorBooking.status).toBe("SCHEDULED");
      expect(doctorBooking.appointmentType).toBe("FOLLOW_UP");
      expect(doctorBooking.createdBy).toBe(doctor1UserId);

      // Verify internal_referrals row was atomically transitioned to SCHEDULED
      const [resolvedReferral] = await db
        .select()
        .from(internalReferrals)
        .where(eq(internalReferrals.id, referralId));

      expect(resolvedReferral).toBeDefined();
      expect(resolvedReferral?.status).toBe("SCHEDULED");
      expect(resolvedReferral?.resolvedByUserId).toBe(doctor1UserId);
      expect(resolvedReferral?.resolvedAt).not.toBeNull();

      // Verify INTERNAL_REFERRAL_RESOLVED audit event was recorded
      const [referralAudit] = await db
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.resourceType, "internal_referral"),
            eq(auditLogs.resourceId, referralId),
            eq(auditLogs.action, "INTERNAL_REFERRAL_RESOLVED"),
          ),
        );
      expect(referralAudit).toBeDefined();
      expect(referralAudit?.actorId).toBe(doctor1UserId);
      expect(referralAudit?.patientId).toBe(patientWithSocialNameId);

      // PSYCHOLOGIST can also create a follow-up appointment
      const psyBooking = await createAppointment(
        psychologistActor,
        {
          patientId: patientLegalNameOnlyId,
          professionalId: doctor2ProfId,
          specialtyId: activeSpecialtyId,
          scheduledStart: "2027-03-16T11:00:00-03:00",
          scheduledEnd: "2027-03-16T11:30:00-03:00",
          appointmentType: "FOLLOW_UP",
        },
        clientMeta,
        db,
      );
      createdAppointmentIds.push(psyBooking.id);
      expect(psyBooking.status).toBe("SCHEDULED");
      expect(psyBooking.createdBy).toBe(psychologistUserId);

      // Clinicians still cannot update existing appointments (403)
      await expect(
        updateAppointment(
          doctor1Actor,
          generateUuidV7(),
          { status: "CONFIRMED" },
          clientMeta,
          db,
        ),
      ).rejects.toBeInstanceOf(AuthorizationError);
    });

    it("scopes DOCTOR appointment listing to their own professionalId and denies querying another professional", async () => {
      const ownAppointments = await listAppointments(
        doctor1Actor,
        { date: "2027-03-10" },
        db,
      );
      expect(ownAppointments.length).toBeGreaterThanOrEqual(1);
      expect(
        ownAppointments.every((item) => item.professionalId === doctor1ProfId),
      ).toBe(true);

      await expect(
        listAppointments(
          doctor1Actor,
          { date: "2027-03-10", professionalId: doctor2ProfId },
          db,
        ),
      ).rejects.toBeInstanceOf(AuthorizationError);
    });
  });
});
