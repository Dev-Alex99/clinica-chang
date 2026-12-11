import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Client, Pool } from "pg";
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
import { lockEncounter } from "@/db/row-locks";
import { generateUuidV7 } from "@/db/uuid";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { createTenantScope, LEGACY_CLINIC_ID } from "@/db/tenant-scope";
import { listAuditLogs } from "@/lib/admin/audit-console-service";
import { AUDIT_ACTION_OPTIONS } from "@/lib/audit/audit-actions";
import { signMinimalClinicalRecord } from "@/test/clinical-record-fixtures";
import { fulfilledValue, inScope, raceBehindLock, rejectionReason } from "@/test/concurrency";
import {
  checkInEncounter,
  InvalidTransitionError,
  listEncounters,
  OptimisticLockError,
  reassignEncounter,
  transitionEncounter,
} from "./encounter-service";
import { CLINIC_QUEUE_CHANNEL, queueEventPayloadSchema } from "./sse-hub";
import type { QueueEventPayload } from "./sse-hub";
import { clinicSessionOptions, legacyClinicScope } from "@/test/test-clinic";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-encounter-service",
};

describe("encounter-service integration tests (clinica_chang_test)", () => {
  let pool: Pool;
  let db: AppDatabase;
  let listenerClient: Client;
  const receivedNotifications: QueueEventPayload[] = [];

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);

  let secretary1UserId: string;
  let secretary2UserId: string;
  let doctor1UserId: string;
  let doctor2UserId: string;
  let doctor1ProfId: string;
  let doctor2ProfId: string;
  let specialtyId: string;
  let room1Id: string;
  let room2Id: string;
  let patient1Id: string;
  let patient2Id: string;

  let secretary1Actor: AuthActor;
  let secretary2Actor: AuthActor;
  let doctor1Actor: AuthActor;
  let doctor2Actor: AuthActor;

  beforeAll(async () => {
    const connectionString = inject("testDatabaseUrl");
    pool = new Pool({ connectionString, options: clinicSessionOptions(LEGACY_CLINIC_ID) });
    db = drizzle(pool, { schema });

    listenerClient = new Client({ connectionString });
    await listenerClient.connect();
    await listenerClient.query(`LISTEN ${CLINIC_QUEUE_CHANNEL}`);
    listenerClient.on("notification", (msg) => {
      if (msg.channel !== CLINIC_QUEUE_CHANNEL || msg.payload === undefined) {
        return;
      }
      const parsed = queueEventPayloadSchema.safeParse(JSON.parse(msg.payload));
      if (parsed.success) {
        receivedNotifications.push(parsed.data);
      }
    });

    secretary1UserId = generateUuidV7();
    secretary2UserId = generateUuidV7();
    doctor1UserId = generateUuidV7();
    doctor2UserId = generateUuidV7();
    doctor1ProfId = generateUuidV7();
    doctor2ProfId = generateUuidV7();
    specialtyId = generateUuidV7();
    room1Id = generateUuidV7();
    room2Id = generateUuidV7();
    patient1Id = generateUuidV7();
    patient2Id = generateUuidV7();

    const dummyHash =
      "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

    await db.insert(users).values([
      {
        id: secretary1UserId,
        email: `sec1.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Maria Secretária 1",
      },
      {
        id: secretary2UserId,
        email: `sec2.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Carla Secretária 2",
      },
      {
        id: doctor1UserId,
        email: `doc1.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Dr. João Clínico",
      },
      {
        id: doctor2UserId,
        email: `doc2.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Dra. Ana Alergista",
      },
    ]);

    await db.insert(rooms).values([
      {
        id: room1Id,
        code: `C1-${runSuffix.slice(0, 6)}`,
        namePt: `Consultório 01 ${runSuffix}`,
        roomType: "GENERAL",
      },
      {
        id: room2Id,
        code: `C2-${runSuffix.slice(0, 6)}`,
        namePt: `Consultório 02 ${runSuffix}`,
        roomType: "GENERAL",
      },
    ]);

    await db.insert(specialties).values({
      id: specialtyId,
      code: `CG_${runSuffix}`,
      namePt: `Clínica Geral ${runSuffix}`,
      recordDomain: "MEDICAL",
      payloadSchemaKey: "general_medicine_v1",
      defaultDurationMin: 30,
    });

    await db.insert(professionals).values([
      {
        id: doctor1ProfId,
        userId: doctor1UserId,
        councilType: "CRM",
        councilNumber: `D1${runSuffix.slice(0, 8)}`,
        councilUf: "BA",
        cboCode: "225125",
        defaultRoomId: room1Id,
        signatureTitlePt: `Dr. João Clínico — CRM-BA D1${runSuffix.slice(0, 8)}`,
      },
      {
        id: doctor2ProfId,
        userId: doctor2UserId,
        councilType: "CRM",
        councilNumber: `D2${runSuffix.slice(0, 8)}`,
        councilUf: "BA",
        cboCode: "225110",
        defaultRoomId: room2Id,
        signatureTitlePt: `Dra. Ana Alergista — CRM-BA D2${runSuffix.slice(0, 8)}`,
      },
    ]);

    await db.insert(patients).values([
      {
        id: patient1Id,
        fullName: `José Nascimento ${runSuffix}`,
        socialName: `Zé Social ${runSuffix}`,
        birthDate: "1945-03-10",
        biologicalSex: "MALE",
        phone: "71988887777",
        createdBy: secretary1UserId,
      },
      {
        id: patient2Id,
        fullName: `Luiza Santos ${runSuffix}`,
        birthDate: "1992-08-22",
        biologicalSex: "FEMALE",
        phone: "71977776666",
        createdBy: secretary1UserId,
      },
    ]);

    secretary1Actor = {
      userId: secretary1UserId,
      roles: ["SECRETARY"],
      isActive: true,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    };

    secretary2Actor = {
      userId: secretary2UserId,
      roles: ["SECRETARY"],
      isActive: true,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    };

    doctor1Actor = {
      userId: doctor1UserId,
      roles: ["DOCTOR"],
      isActive: true,
      professionalId: doctor1ProfId,
      councilType: "CRM",
      councilNumber: `D1${runSuffix.slice(0, 8)}`,
      councilActive: true,
    };

    doctor2Actor = {
      userId: doctor2UserId,
      roles: ["DOCTOR"],
      isActive: true,
      professionalId: doctor2ProfId,
      councilType: "CRM",
      councilNumber: `D2${runSuffix.slice(0, 8)}`,
      councilActive: true,
    };
  });

  afterAll(async () => {
    await listenerClient.end();
    await pool.end();
  });

  it("checks in from an appointment, runs WAITING -> CALLED -> IN_PROGRESS -> FINISHED, updates appointment & writes audit logs", async () => {
    const appointmentId = generateUuidV7();
    const start = new Date();
    const end = new Date(start.getTime() + 30 * 60 * 1000);

    await db.insert(appointments).values({
      id: appointmentId,
      patientId: patient1Id,
      professionalId: doctor1ProfId,
      specialtyId,
      roomId: room1Id,
      scheduledStart: start,
      scheduledEnd: end,
      appointmentType: "FIRST_VISIT",
      status: "CONFIRMED",
      createdBy: secretary1UserId,
    });

    // Check-in by secretary
    const checkedIn = await checkInEncounter(
      legacyClinicScope(db),
      secretary1Actor,
      {
        appointmentId,
        priorityLevel: "PRIORITY_LEGAL",
      },
      CLIENT_META,
    );

    expect(checkedIn.status).toBe("WAITING");
    expect(checkedIn.version).toBe(1);
    expect(checkedIn.appointmentId).toBe(appointmentId);
    expect(checkedIn.patientDisplayName).toBe(`Zé Social ${runSuffix}`);
    expect(checkedIn.priorityLevel).toBe("PRIORITY_LEGAL");
    expect(checkedIn.calledAt).toBeNull();
    expect(checkedIn.startedAt).toBeNull();
    expect(checkedIn.finishedAt).toBeNull();

    // Appointment should now be CHECKED_IN
    const [apptAfterCheckIn] = await db
      .select({ status: appointments.status })
      .from(appointments)
      .where(eq(appointments.id, appointmentId));
    expect(apptAfterCheckIn?.status).toBe("CHECKED_IN");

    // WAITING -> CALLED by Doctor 1
    const called = await transitionEncounter(
      legacyClinicScope(db),
      doctor1Actor,
      checkedIn.id,
      { targetStatus: "CALLED", version: checkedIn.version },
      CLIENT_META,
    );
    expect(called.status).toBe("CALLED");
    expect(called.version).toBe(2);
    expect(called.calledAt).not.toBeNull();

    // CALLED -> IN_PROGRESS by Doctor 1
    const inProgress = await transitionEncounter(
      legacyClinicScope(db),
      doctor1Actor,
      called.id,
      { targetStatus: "IN_PROGRESS", version: called.version },
      CLIENT_META,
    );
    expect(inProgress.status).toBe("IN_PROGRESS");
    expect(inProgress.version).toBe(3);
    expect(inProgress.startedAt).not.toBeNull();

    // IN_PROGRESS -> FINISHED by Doctor 1, once the prontuário is signed
    await signMinimalClinicalRecord(legacyClinicScope(db), doctor1Actor, inProgress.id);
    const finished = await transitionEncounter(
      legacyClinicScope(db),
      doctor1Actor,
      inProgress.id,
      { targetStatus: "FINISHED", version: inProgress.version },
      CLIENT_META,
    );
    expect(finished.status).toBe("FINISHED");
    expect(finished.version).toBe(4);
    expect(finished.finishedAt).not.toBeNull();

    // Appointment should now be COMPLETED
    const [apptAfterFinish] = await db
      .select({ status: appointments.status })
      .from(appointments)
      .where(eq(appointments.id, appointmentId));
    expect(apptAfterFinish?.status).toBe("COMPLETED");

    // Further transition from FINISHED must throw InvalidTransitionError (422)
    await expect(
      transitionEncounter(
        legacyClinicScope(db),
        doctor1Actor,
        finished.id,
        { targetStatus: "WAITING", version: finished.version },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(InvalidTransitionError);

    // Verify 4 atomic audit logs were written (1 check-in + 3 transitions)
    const encounterAudits = await db
      .select({ action: auditLogs.action })
      .from(auditLogs)
      .where(and(eq(auditLogs.resourceType, "encounter"), eq(auditLogs.resourceId, checkedIn.id)));
    expect(encounterAudits).toHaveLength(4);
    expect(encounterAudits.map((row) => row.action)).toEqual([
      "ENCOUNTER_CHECK_IN",
      "ENCOUNTER_STATUS_CHANGE",
      "ENCOUNTER_STATUS_CHANGE",
      "ENCOUNTER_STATUS_CHANGE",
    ]);

    // Verify pg_notify events were delivered with zero PII
    const forThisEncounter = receivedNotifications.filter(
      (evt) => evt.encounterId === checkedIn.id,
    );
    expect(forThisEncounter.length).toBeGreaterThanOrEqual(4);
    expect(forThisEncounter.map((evt) => evt.type)).toEqual([
      "ENCOUNTER_CREATED",
      "ENCOUNTER_UPDATED",
      "ENCOUNTER_UPDATED",
      "ENCOUNTER_UPDATED",
    ]);
  });

  it("re-routes an encounter (reassignEncounter) from CALLED back to WAITING with new professional, room, and priority", async () => {
    const walkIn = await checkInEncounter(
      legacyClinicScope(db),
      secretary1Actor,
      {
        patientId: patient2Id,
        professionalId: doctor1ProfId,
        specialtyId,
        roomId: room1Id,
        priorityLevel: "NORMAL",
      },
      CLIENT_META,
    );

    const called = await transitionEncounter(
      legacyClinicScope(db),
      doctor1Actor,
      walkIn.id,
      { targetStatus: "CALLED", version: walkIn.version },
      CLIENT_META,
    );
    expect(called.status).toBe("CALLED");
    expect(called.calledAt).not.toBeNull();

    // Secretary reassigns to Doctor 2 / Room 2 / URGENT
    const reassigned = await reassignEncounter(
      legacyClinicScope(db),
      secretary2Actor,
      called.id,
      {
        version: called.version,
        professionalId: doctor2ProfId,
        roomId: room2Id,
        priorityLevel: "URGENT",
        reason: "Atraso no consultório 01",
      },
      CLIENT_META,
    );

    expect(reassigned.status).toBe("WAITING");
    expect(reassigned.calledAt).toBeNull();
    expect(reassigned.professionalId).toBe(doctor2ProfId);
    expect(reassigned.roomId).toBe(room2Id);
    expect(reassigned.priorityLevel).toBe("URGENT");
    expect(reassigned.version).toBe(3);

    // Doctor 2 sees it in their queue; Doctor 1 no longer sees it
    const doc2Queue = await listEncounters(legacyClinicScope(db), doctor2Actor, { mineOnly: true });
    expect(doc2Queue.some((item) => item.id === reassigned.id)).toBe(true);

    const doc1Queue = await listEncounters(legacyClinicScope(db), doctor1Actor, { mineOnly: true });
    expect(doc1Queue.some((item) => item.id === reassigned.id)).toBe(false);

    // Verify ENCOUNTER_REASSIGNED notification contains previousProfessionalId
    const reassignNotif = receivedNotifications.find(
      (evt) => evt.encounterId === reassigned.id && evt.type === "ENCOUNTER_REASSIGNED",
    );
    expect(reassignNotif).toBeDefined();
    expect(reassignNotif?.professionalId).toBe(doctor2ProfId);
    expect(reassignNotif?.previousProfessionalId).toBe(doctor1ProfId);
  });

  it("enforces multi-secretary optimistic locking (409 OptimisticLockError) on stale and concurrent mutations", async () => {
    const enc = await checkInEncounter(
      legacyClinicScope(db),
      secretary1Actor,
      {
        patientId: patient2Id,
        professionalId: doctor1ProfId,
        specialtyId,
        roomId: room1Id,
        priorityLevel: "NORMAL",
      },
      CLIENT_META,
    );
    expect(enc.version).toBe(1);

    // Concurrent race: Secretary 1 calls while Secretary 2 cancels using the same version=1. Both
    // queue on the encounter row, so the call wins and the cancel finds the version moved on.
    const [res1, res2] = await raceBehindLock({
      observer: db,
      open: inScope(legacyClinicScope(db)),
      hold: (tx) => lockEncounter(tx, enc.id),
      racers: [
        () =>
          transitionEncounter(
            legacyClinicScope(db),
            secretary1Actor,
            enc.id,
            { targetStatus: "CALLED", version: 1 },
            CLIENT_META,
          ),
        () =>
          transitionEncounter(
            legacyClinicScope(db),
            secretary2Actor,
            enc.id,
            { targetStatus: "CANCELLED", version: 1 },
            CLIENT_META,
          ),
      ],
    });
    expect(fulfilledValue(res1)).toMatchObject({ status: "CALLED" });

    const rejectedReason = rejectionReason(res2);
    expect(rejectedReason).toBeInstanceOf(OptimisticLockError);
    if (rejectedReason instanceof OptimisticLockError) {
      expect(rejectedReason.statusCode).toBe(409);
      expect(rejectedReason.userMessagePtBr).toBe(
        "Este atendimento foi atualizado por outro usuário. Recarregue a fila.",
      );
    }

    // Sequential stale-version reassign must also fail with 409 OptimisticLockError
    await expect(
      reassignEncounter(
        legacyClinicScope(db),
        secretary2Actor,
        enc.id,
        { version: 1, roomId: room2Id },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(OptimisticLockError);

    // DB row should be at version 2
    const [row] = await db
      .select({ version: encounters.version })
      .from(encounters)
      .where(eq(encounters.id, enc.id));
    expect(row?.version).toBe(2);
  });

  it("enforces RBAC: doctors cannot check in encounters or mutate another professional's encounter", async () => {
    await expect(
      checkInEncounter(
        legacyClinicScope(db),
        doctor1Actor,
        {
          patientId: patient1Id,
          professionalId: doctor1ProfId,
          specialtyId,
          roomId: room1Id,
          priorityLevel: "NORMAL",
        },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);

    const encForDoc1 = await checkInEncounter(
      legacyClinicScope(db),
      secretary1Actor,
      {
        patientId: patient1Id,
        professionalId: doctor1ProfId,
        specialtyId,
        roomId: room1Id,
        priorityLevel: "NORMAL",
      },
      CLIENT_META,
    );

    await expect(
      transitionEncounter(
        legacyClinicScope(db),
        doctor2Actor,
        encForDoc1.id,
        { targetStatus: "CALLED", version: encForDoc1.version },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);
  });
  it("lets ADMIN filter the audit console by the pt-BR check-in and status-change options and find the events checkInEncounter and transitionEncounter wrote", async () => {
    const adminActor: AuthActor = {
      userId: secretary1UserId,
      roles: ["ADMIN"],
      isActive: true,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    };
    const walkInPatientId = generateUuidV7();
    await db.insert(patients).values({
      id: walkInPatientId,
      fullName: `Paciente Auditoria ${runSuffix}`,
      birthDate: "1980-01-15",
      biologicalSex: "FEMALE",
      phone: "71966665555",
      createdBy: secretary1UserId,
    });

    const checkedIn = await checkInEncounter(
      legacyClinicScope(db),
      secretary1Actor,
      {
        patientId: walkInPatientId,
        professionalId: doctor2ProfId,
        specialtyId,
        roomId: room2Id,
      },
      CLIENT_META,
    );
    const called = await transitionEncounter(
      legacyClinicScope(db),
      doctor2Actor,
      checkedIn.id,
      { targetStatus: "CALLED", version: checkedIn.version },
      CLIENT_META,
    );

    const checkInOption = AUDIT_ACTION_OPTIONS.find(
      (option) => option.label === "Check-in realizado",
    );
    const statusChangeOption = AUDIT_ACTION_OPTIONS.find(
      (option) => option.label === "Status de atendimento alterado",
    );
    expect(checkInOption).toBeDefined();
    expect(statusChangeOption).toBeDefined();
    if (checkInOption === undefined || statusChangeOption === undefined) {
      return;
    }

    const checkInResult = await listAuditLogs(createTenantScope(LEGACY_CLINIC_ID, db), adminActor, {
      action: checkInOption.value,
      resourceType: "encounter",
      limit: 200,
    });
    expect(checkInResult.items.some((item) => item.resourceId === checkedIn.id)).toBe(true);

    const statusChangeResult = await listAuditLogs(
      createTenantScope(LEGACY_CLINIC_ID, db),
      adminActor,
      { action: statusChangeOption.value, resourceType: "encounter", limit: 200 },
    );
    expect(statusChangeResult.items.some((item) => item.resourceId === called.id)).toBe(true);
  });
});
