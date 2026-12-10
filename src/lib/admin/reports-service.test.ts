import { and, desc, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppDatabase } from "@/db";
import type { ClinicId } from "@/db/clinic-id";
import {
  appointments,
  auditLogs,
  encounters,
  patients,
  professionals,
  rooms,
  specialties,
  userRoles,
  users,
} from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import {
  escapeCsvCell,
  exportDailyOperationalReportCsv,
  formatDailyReportCsv,
  getDailyOperationalReport,
} from "./reports-service";
import type { DailyOperationalReport } from "./reports-service";

describe("Admin daily operational report service integration tests", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  /** Schema owner: fixtures are written as owner, each row naming its clinic explicitly. */
  let db: AppDatabase;
  let clinicId: ClinicId;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);
  const reportDate = "2026-09-15";

  let adminActor: AuthActor;
  let doctorActor: AuthActor;
  let secretaryActor: AuthActor;
  let psychologistActor: AuthActor;

  let doctorProfId: string;
  let psychProfId: string;
  let roomId: string;
  let specialtyMedicalId: string;
  let specialtyPsychId: string;
  let patientId: string;

  const clientMeta: RequestClientMetadata = {
    ipAddress: "127.0.0.1",
    userAgent: "vitest-admin-reports-service",
  };

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    db = databases.owner;
    clinicId = clinic.clinicId;

    const adminUserId = generateUuidV7();
    const doctorUserId = generateUuidV7();
    const secretaryUserId = generateUuidV7();
    const psychUserId = generateUuidV7();

    doctorProfId = generateUuidV7();
    psychProfId = generateUuidV7();
    roomId = generateUuidV7();
    specialtyMedicalId = generateUuidV7();
    specialtyPsychId = generateUuidV7();
    patientId = generateUuidV7();

    const dummyHash =
      "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

    await db.insert(users).values([
      {
        id: adminUserId,
        email: `admin.rpt.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Admin Relatório Teste",
      },
      {
        id: doctorUserId,
        email: `doc.rpt.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: `Dr. Alberto Chang ${runSuffix}`,
      },
      {
        id: secretaryUserId,
        email: `sec.rpt.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: "Secretária Relatório Teste",
      },
      {
        id: psychUserId,
        email: `psi.rpt.${runSuffix}@clinicachang.local`,
        passwordHash: dummyHash,
        fullName: `Psi. Beatriz Lima ${runSuffix}`,
      },
    ]);

    await db.insert(userRoles).values([
      { clinicId, userId: adminUserId, role: "ADMIN" },
      { clinicId, userId: doctorUserId, role: "DOCTOR" },
      { clinicId, userId: secretaryUserId, role: "SECRETARY" },
      { clinicId, userId: psychUserId, role: "PSYCHOLOGIST" },
    ]);

    await db.insert(rooms).values({
      id: roomId,
      clinicId,
      code: `RPT-${runSuffix.slice(0, 8).toUpperCase()}`,
      namePt: `Consultório Relatório ${runSuffix}`,
      roomType: "GENERAL",
    });

    await db.insert(specialties).values([
      {
        id: specialtyMedicalId,
        clinicId,
        code: `MED_RPT_${runSuffix.toUpperCase()}`,
        namePt: "Clínica Geral (Teste)",
        recordDomain: "MEDICAL",
      },
      {
        id: specialtyPsychId,
        clinicId,
        code: `PSI_RPT_${runSuffix.toUpperCase()}`,
        namePt: "Psicologia (Teste)",
        recordDomain: "PSYCHOLOGY",
        payloadSchemaKey: "psychology_v1",
      },
    ]);

    await db.insert(professionals).values([
      {
        id: doctorProfId,
        clinicId,
        userId: doctorUserId,
        councilType: "CRM",
        councilNumber: `RPTM${runSuffix.slice(0, 6)}`,
        councilUf: "BA",
        cboCode: "225125",
        defaultRoomId: roomId,
        signatureTitlePt: "Médico Clínico",
      },
      {
        id: psychProfId,
        clinicId,
        userId: psychUserId,
        councilType: "CRP",
        councilNumber: `RPTP${runSuffix.slice(0, 6)}`,
        councilUf: "BA",
        cboCode: "251510",
        defaultRoomId: roomId,
        signatureTitlePt: "Psicóloga",
      },
    ]);

    await db.insert(patients).values({
      id: patientId,
      clinicId,
      fullName: "Paciente Relatório Teste",
      birthDate: "1990-05-10",
      biologicalSex: "FEMALE",
      phone: "71999990000",
      createdBy: secretaryUserId,
    });

    // Seed encounters on reportDate (America/Bahia = UTC-03:00):
    // Doctor:
    //   1) FINISHED: check-in 09:00, started 09:10 (wait 10m), finished 09:35 (consult 25m)
    //   2) FINISHED: check-in 10:00, started 10:20 (wait 20m), finished 10:55 (consult 35m)
    //      -> avgWait = (10+20)/2 = 15, avgConsult = (25+35)/2 = 30
    //   3) IN_PROGRESS: check-in 11:00, called 11:15, started 11:15 (wait 15m)
    //      -> avgWait = (10+20+15)/3 = 15
    //   4) WAITING: check-in 11:30 (no waitEnd yet)
    //   5) NO_SHOW (appointment without encounter) on 2026-09-15 14:00 -03:00
    // Psychologist:
    //   1) FINISHED: check-in 13:00, called 13:05, started 13:06 (wait 6m), finished 13:56 (consult 50m)
    //   2) CANCELLED encounter on 2026-09-15 15:00 -03:00
    // Out-of-date encounter (should be excluded):
    //   Doctor FINISHED on 2026-09-14 23:30 -03:00 (which is 2026-09-15 02:30 UTC!)
    const enc1 = generateUuidV7();
    const enc2 = generateUuidV7();
    const enc3 = generateUuidV7();
    const enc4 = generateUuidV7();
    const enc5 = generateUuidV7();
    const enc6 = generateUuidV7();
    const encPrevDay = generateUuidV7();
    const apptNoShow = generateUuidV7();

    await db.insert(appointments).values({
      id: apptNoShow,
      clinicId,
      patientId,
      professionalId: doctorProfId,
      specialtyId: specialtyMedicalId,
      roomId,
      scheduledStart: new Date(`${reportDate}T14:00:00.000-03:00`),
      scheduledEnd: new Date(`${reportDate}T14:30:00.000-03:00`),
      status: "NO_SHOW",
      createdBy: secretaryUserId,
    });

    await db.insert(encounters).values([
      {
        id: enc1,
        clinicId,
        patientId,
        professionalId: doctorProfId,
        specialtyId: specialtyMedicalId,
        roomId,
        queueNumber: "R001",
        status: "FINISHED",
        checkedInAt: new Date(`${reportDate}T09:00:00.000-03:00`),
        calledAt: new Date(`${reportDate}T09:08:00.000-03:00`),
        startedAt: new Date(`${reportDate}T09:10:00.000-03:00`),
        finishedAt: new Date(`${reportDate}T09:35:00.000-03:00`),
        checkedInBy: secretaryUserId,
      },
      {
        id: enc2,
        clinicId,
        patientId,
        professionalId: doctorProfId,
        specialtyId: specialtyMedicalId,
        roomId,
        queueNumber: "R002",
        status: "FINISHED",
        checkedInAt: new Date(`${reportDate}T10:00:00.000-03:00`),
        calledAt: new Date(`${reportDate}T10:18:00.000-03:00`),
        startedAt: new Date(`${reportDate}T10:20:00.000-03:00`),
        finishedAt: new Date(`${reportDate}T10:55:00.000-03:00`),
        checkedInBy: secretaryUserId,
      },
      {
        id: enc3,
        clinicId,
        patientId,
        professionalId: doctorProfId,
        specialtyId: specialtyMedicalId,
        roomId,
        queueNumber: "R003",
        status: "IN_PROGRESS",
        checkedInAt: new Date(`${reportDate}T11:00:00.000-03:00`),
        calledAt: new Date(`${reportDate}T11:15:00.000-03:00`),
        startedAt: new Date(`${reportDate}T11:15:00.000-03:00`),
        checkedInBy: secretaryUserId,
      },
      {
        id: enc4,
        clinicId,
        patientId,
        professionalId: doctorProfId,
        specialtyId: specialtyMedicalId,
        roomId,
        queueNumber: "R004",
        status: "WAITING",
        checkedInAt: new Date(`${reportDate}T11:30:00.000-03:00`),
        checkedInBy: secretaryUserId,
      },
      {
        id: enc5,
        clinicId,
        patientId,
        professionalId: psychProfId,
        specialtyId: specialtyPsychId,
        roomId,
        queueNumber: "R005",
        status: "FINISHED",
        checkedInAt: new Date(`${reportDate}T13:00:00.000-03:00`),
        calledAt: new Date(`${reportDate}T13:05:00.000-03:00`),
        startedAt: new Date(`${reportDate}T13:06:00.000-03:00`),
        finishedAt: new Date(`${reportDate}T13:56:00.000-03:00`),
        checkedInBy: secretaryUserId,
      },
      {
        id: enc6,
        clinicId,
        patientId,
        professionalId: psychProfId,
        specialtyId: specialtyPsychId,
        roomId,
        queueNumber: "R006",
        status: "CANCELLED",
        checkedInAt: new Date(`${reportDate}T15:00:00.000-03:00`),
        checkedInBy: secretaryUserId,
      },
      {
        id: encPrevDay,
        clinicId,
        patientId,
        professionalId: doctorProfId,
        specialtyId: specialtyMedicalId,
        roomId,
        queueNumber: "R000",
        status: "FINISHED",
        checkedInAt: new Date("2026-09-14T23:30:00.000-03:00"),
        startedAt: new Date("2026-09-14T23:35:00.000-03:00"),
        finishedAt: new Date("2026-09-14T23:55:00.000-03:00"),
        checkedInBy: secretaryUserId,
      },
    ]);

    adminActor = {
      userId: adminUserId,
      roles: ["ADMIN"],
      activeRole: "ADMIN",
      isActive: true,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    };

    doctorActor = {
      userId: doctorUserId,
      roles: ["DOCTOR"],
      activeRole: "DOCTOR",
      isActive: true,
      professionalId: doctorProfId,
      councilType: "CRM",
      councilNumber: `RPTM${runSuffix.slice(0, 6)}`,
      councilActive: true,
    };

    secretaryActor = {
      userId: secretaryUserId,
      roles: ["SECRETARY"],
      activeRole: "SECRETARY",
      isActive: true,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    };

    psychologistActor = {
      userId: psychUserId,
      roles: ["PSYCHOLOGIST"],
      activeRole: "PSYCHOLOGIST",
      isActive: true,
      professionalId: psychProfId,
      councilType: "CRP",
      councilNumber: `RPTP${runSuffix.slice(0, 6)}`,
      councilActive: true,
    };
  });

  afterAll(async () => {
    await databases.end();
  });

  it("computes accurate per-professional aggregates and clinic-wide totals for America/Bahia date", async () => {
    const report = await getDailyOperationalReport(clinic.scope, adminActor, { date: reportDate });

    expect(report.dateBahia).toBe(reportDate);

    const doctorRow = report.professionals.find((p) => p.professionalId === doctorProfId);
    const psychRow = report.professionals.find((p) => p.professionalId === psychProfId);

    expect(doctorRow).toBeDefined();
    expect(doctorRow).toMatchObject({
      professionalId: doctorProfId,
      professionalName: `Dr. Alberto Chang ${runSuffix}`,
      finishedCount: 2,
      inProgressCount: 1,
      waitingCount: 1,
      noShowCount: 1,
      cancelledCount: 0,
      avgWaitMinutes: 15,
      avgConsultationMinutes: 30,
    });

    expect(psychRow).toBeDefined();
    expect(psychRow).toMatchObject({
      professionalId: psychProfId,
      professionalName: `Psi. Beatriz Lima ${runSuffix}`,
      finishedCount: 1,
      inProgressCount: 0,
      waitingCount: 0,
      noShowCount: 0,
      cancelledCount: 1,
      avgWaitMinutes: 6,
      avgConsultationMinutes: 50,
    });

    // The suite's own clinic holds only these rows, so the clinic-wide totals are exact
    // (weighted average: wait = (10+20+15+6)/4 = 12.75 -> 13; consult = (25+35+50)/3 = 36.67 -> 37).
    expect(report.professionals).toHaveLength(2);
    expect(report.totals).toEqual({
      finishedCount: 3,
      inProgressCount: 1,
      waitingCount: 1,
      noShowCount: 1,
      cancelledCount: 1,
      avgWaitMinutes: 13,
      avgConsultationMinutes: 37,
    });
  });

  it("formats Brazilian Excel CSV with UTF-8 BOM, semicolon delimiter, Portuguese headers, and formula-injection escaping", () => {
    const sampleReport: DailyOperationalReport = {
      dateBahia: "2026-09-15",
      professionals: [
        {
          professionalId: "prof-1",
          professionalName: "=CMD|' /C calc'!A0",
          finishedCount: 4,
          inProgressCount: 1,
          waitingCount: 2,
          noShowCount: 1,
          cancelledCount: 0,
          avgWaitMinutes: 12,
          avgConsultationMinutes: 28,
        },
        {
          professionalId: "prof-2",
          professionalName: 'Dra. "Ana"; Silva',
          finishedCount: 0,
          inProgressCount: 0,
          waitingCount: 1,
          noShowCount: 0,
          cancelledCount: 1,
          avgWaitMinutes: null,
          avgConsultationMinutes: null,
        },
      ],
      totals: {
        finishedCount: 4,
        inProgressCount: 1,
        waitingCount: 3,
        noShowCount: 1,
        cancelledCount: 1,
        avgWaitMinutes: 12,
        avgConsultationMinutes: 28,
      },
    };

    const csv = formatDailyReportCsv(sampleReport);

    // UTF-8 BOM check
    expect(csv.startsWith("\uFEFF")).toBe(true);

    const lines = csv.slice(1).trimEnd().split("\r\n");
    expect(lines[0]).toBe(
      "Profissional;Finalizados;Em Atendimento;Aguardando;Faltas;Cancelados;Espera Média (min);Consulta Média (min)",
    );
    expect(lines[1]).toBe("'=CMD|' /C calc'!A0;4;1;2;1;0;12;28");
    expect(lines[2]).toBe('"Dra. ""Ana""; Silva";0;0;1;0;1;;');
    expect(lines[3]).toBe("Total da Clínica;4;1;3;1;1;12;28");

    // Formula-injection prefix guards for =, +, -, @
    expect(escapeCsvCell("=SUM(A1:A5)")).toBe("'=SUM(A1:A5)");
    expect(escapeCsvCell("+1+1")).toBe("'+1+1");
    expect(escapeCsvCell("-2+3")).toBe("'-2+3");
    expect(escapeCsvCell('@HYPERLINK("http://evil")')).toBe('"\'@HYPERLINK(""http://evil"")"');
  });

  it("records a fail-closed REPORT_EXPORTED audit event when exporting CSV", async () => {
    const exported = await exportDailyOperationalReportCsv(
      clinic.scope,
      adminActor,
      { date: reportDate },
      clientMeta,
    );

    expect(exported.filename).toBe(`clinica-chang-resumo-${reportDate}.csv`);
    expect(exported.csv.startsWith("\uFEFF")).toBe(true);

    const [auditRow] = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.actorId, adminActor.userId),
          eq(auditLogs.action, "REPORT_EXPORTED"),
        ),
      )
      .orderBy(desc(auditLogs.createdAt))
      .limit(1);

    expect(auditRow).toBeDefined();
    expect(auditRow?.resourceType).toBe("clinic_config");
    expect(auditRow?.patientId).toBeNull();
    expect(auditRow?.metadata).toMatchObject({
      reportType: "DAILY_OPERATIONAL",
      format: "csv",
      dateBahia: reportDate,
    });
  });

  it("rejects non-admin actors (DOCTOR, SECRETARY, PSYCHOLOGIST) with 403 AuthorizationError", async () => {
    for (const nonAdmin of [doctorActor, secretaryActor, psychologistActor]) {
      await expect(
        getDailyOperationalReport(clinic.scope, nonAdmin, { date: reportDate }),
      ).rejects.toSatisfy((error: unknown) => {
        return error instanceof AuthorizationError && error.statusCode === 403;
      });

      await expect(
        exportDailyOperationalReportCsv(clinic.scope, nonAdmin, { date: reportDate }, clientMeta),
      ).rejects.toSatisfy((error: unknown) => {
        return error instanceof AuthorizationError && error.statusCode === 403;
      });
    }
  });
});
