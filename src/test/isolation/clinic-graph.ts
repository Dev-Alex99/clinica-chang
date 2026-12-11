import { randomBytes, randomInt } from "node:crypto";
import { eq } from "drizzle-orm";
import {
  appointments,
  clinicalRecordImages,
  clinicInvitations,
  clinics,
  encounters,
  patientAllergies,
  patientAllergyReports,
  patientConditions,
  patientMedications,
  patientOnboardingLinks,
  patients,
  professionalSchedules,
  professionalSpecialties,
  professionals,
  rooms,
  specialties,
  userRoles,
  users,
} from "@/db/schema";
import type { UserRole } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { grantChartAccess } from "@/lib/clinical/chart-access-service";
import {
  addClinicalRecordAddendum,
  createClinicalRecord,
  signClinicalRecord,
} from "@/lib/clinical/clinical-service";
import { recordExternalExamResult } from "@/lib/clinical/exam-result-values-service";
import {
  recordImmunotherapyDose,
  recordImmunotherapyReaction,
} from "@/lib/immunotherapy/immunotherapy-dose-service";
import { startImmunotherapyCourse } from "@/lib/immunotherapy/immunotherapy-service";
import { generateInvitationCode, hashInvitationCode } from "@/lib/invitations/invitation-code";
import { recordTriage } from "@/lib/triage/triage-service";
import { hashOnboardingToken } from "@/lib/onboarding/onboarding-service";
import {
  addPsychologyAddendum,
  createPsychologyRecord,
  signPsychologyRecord,
} from "@/lib/psychology/psychology-service";
import { buildValidCpf } from "../cpf";
import type { TestClinic } from "../test-clinic";
import { insertPaperwork } from "./clinic-graph-paperwork";

export const GRAPH_CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-isolation",
};

const DUMMY_PASSWORD_HASH =
  "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

/** Ids of one row in every clinic table, all written inside the clinic's scope. */
export interface ClinicGraphIds {
  readonly adminUserId: string;
  readonly secretaryUserId: string;
  readonly doctorUserId: string;
  readonly doctorProfessionalId: string;
  readonly psychologistUserId: string;
  readonly psychologistProfessionalId: string;
  readonly roomId: string;
  readonly specialtyId: string;
  readonly psychologySpecialtyId: string;
  readonly scheduleId: string;
  readonly patientId: string;
  readonly allergyId: string;
  readonly conditionId: string;
  readonly medicationId: string;
  readonly onboardingLinkId: string;
  readonly allergyReportId: string;
  readonly appointmentId: string;
  readonly encounterId: string;
  readonly clinicalRecordId: string;
  readonly psychologyEncounterId: string;
  readonly psychologyRecordId: string;
  readonly documentId: string;
  readonly shareLinkId: string;
  readonly attachmentId: string;
  readonly consentTermId: string;
  readonly referralId: string;
  readonly templateId: string;
  readonly examOrderId: string;
  /** An external result: its exam order and lab values have no encounter (review N17). */
  readonly externalExamOrderId: string;
  /** The signed record's report image. */
  readonly reportImageId: string;
  readonly servicePriceId: string;
  readonly paymentId: string;
  readonly scheduleBlockId: string;
  readonly tvDeviceId: string;
  readonly invitationId: string;
  readonly immunotherapyCourseId: string;
  /** A dose still awaiting its reaction (another dose of the course has one). */
  readonly immunotherapyDoseId: string;
  /** Email of the doctor's account: what "Adicionar membro" of another clinic would type. */
  readonly doctorEmail: string;
}

/** Raw public secrets of the clinic's token-located rows (the database keeps only their hashes). */
export interface ClinicGraphTokens {
  readonly onboarding: string;
  readonly consent: string;
  readonly share: string;
  readonly tvDevice: string;
  readonly verificationCode: string;
  /** Code of a pending invitation to join the clinic. */
  readonly invitation: string;
}

export interface ClinicGraphActors {
  readonly admin: AuthActor;
  readonly secretary: AuthActor;
  readonly doctor: AuthActor;
  readonly psychologist: AuthActor;
}

export interface ClinicGraph {
  readonly clinic: TestClinic;
  /** Written into the clinic's free text (names, notes, titles): finding it elsewhere is a leak. */
  readonly tag: string;
  readonly ids: ClinicGraphIds;
  readonly tokens: ClinicGraphTokens;
  readonly actors: ClinicGraphActors;
}

function staffActor(
  userId: string,
  role: UserRole,
  professional: { readonly id: string; readonly councilType: "CRM" | "CRP" } | null,
): AuthActor {
  return {
    userId,
    roles: [role],
    activeRole: role,
    isActive: true,
    professionalId: professional?.id ?? null,
    councilType: professional?.councilType ?? null,
    councilNumber: professional === null ? null : `${professional.councilType}-ISO`,
    ...(professional === null ? {} : { councilActive: true }),
  };
}

function suffix(): string {
  return randomBytes(5).toString("hex");
}

async function insertMember(tx: TenantTx, tag: string, role: UserRole): Promise<string> {
  const userId = generateUuidV7();
  await tx.insert(users).values({
    id: userId,
    email: `iso.${suffix()}@clinicachang.local`,
    passwordHash: DUMMY_PASSWORD_HASH,
    fullName: `${role} ${tag}`,
  });
  await tx.insert(userRoles).values({ userId, role });
  return userId;
}

async function insertProfessional(
  tx: TenantTx,
  tag: string,
  role: "DOCTOR" | "PSYCHOLOGIST",
): Promise<{ readonly userId: string; readonly professionalId: string }> {
  const userId = await insertMember(tx, tag, role);
  const professionalId = generateUuidV7();
  const councilType = role === "PSYCHOLOGIST" ? "CRP" : "CRM";
  await tx.insert(professionals).values({
    id: professionalId,
    userId,
    councilType,
    councilNumber: `I${suffix()}`,
    cboCode: councilType === "CRP" ? "251510" : "225125",
    signatureTitlePt: `${role} ${tag}`,
  });
  return { userId, professionalId };
}

export interface TeamRows {
  readonly adminUserId: string;
  readonly secretaryUserId: string;
  readonly doctor: { readonly userId: string; readonly professionalId: string };
  readonly psychologist: { readonly userId: string; readonly professionalId: string };
  readonly roomId: string;
  readonly specialtyId: string;
  readonly psychologySpecialtyId: string;
  readonly scheduleId: string;
}

async function insertTeam(tx: TenantTx, tag: string): Promise<TeamRows> {
  const adminUserId = await insertMember(tx, tag, "ADMIN");
  const secretaryUserId = await insertMember(tx, tag, "SECRETARY");
  const doctor = await insertProfessional(tx, tag, "DOCTOR");
  const psychologist = await insertProfessional(tx, tag, "PSYCHOLOGIST");
  const roomId = generateUuidV7();
  await tx.insert(rooms).values({ id: roomId, code: `I${suffix()}`, namePt: `Sala ${tag}` });
  const specialtyId = generateUuidV7();
  await tx.insert(specialties).values({
    id: specialtyId,
    code: `I_${suffix()}`,
    namePt: `Clínica ${tag}`,
    recordDomain: "MEDICAL",
    payloadSchemaKey: "general_medicine_v1",
  });
  const psychologySpecialtyId = generateUuidV7();
  await tx.insert(specialties).values({
    id: psychologySpecialtyId,
    code: `I_${suffix()}`,
    namePt: `Psicologia ${tag}`,
    recordDomain: "PSYCHOLOGY",
    payloadSchemaKey: "psychology_v1",
  });
  await tx.insert(professionalSpecialties).values([
    { professionalId: doctor.professionalId, specialtyId, isPrimary: true },
    {
      professionalId: psychologist.professionalId,
      specialtyId: psychologySpecialtyId,
      isPrimary: true,
    },
  ]);
  const scheduleId = generateUuidV7();
  await tx.insert(professionalSchedules).values({
    id: scheduleId,
    professionalId: doctor.professionalId,
    specialtyId,
    roomId,
    dayOfWeek: 1,
    startTime: "08:00",
    endTime: "12:00",
    // The column defaults to the server's CURRENT_DATE, a day ahead of Bahia late in the evening.
    validFrom: "2020-01-01",
  });
  return {
    adminUserId,
    secretaryUserId,
    doctor,
    psychologist,
    roomId,
    specialtyId,
    psychologySpecialtyId,
    scheduleId,
  };
}

interface PatientRows {
  readonly patientId: string;
  readonly allergyId: string;
  readonly conditionId: string;
  readonly medicationId: string;
  readonly onboardingLinkId: string;
  readonly allergyReportId: string;
}

async function insertPatientChart(
  tx: TenantTx,
  tag: string,
  team: TeamRows,
  onboardingToken: string,
): Promise<PatientRows> {
  const patientId = generateUuidV7();
  await tx.insert(patients).values({
    id: patientId,
    cpf: buildValidCpf(randomInt(100_000_000, 999_999_999)),
    fullName: `Paciente ${tag}`,
    birthDate: "1990-01-01",
    biologicalSex: "FEMALE",
    phone: "73999990000",
    createdBy: team.secretaryUserId,
  });
  const allergyId = generateUuidV7();
  await tx.insert(patientAllergies).values({
    id: allergyId,
    patientId,
    category: "MEDICATION",
    substance: `Substância ${tag}`,
    severity: "MODERATE",
    recordedBy: team.doctor.professionalId,
  });
  const conditionId = generateUuidV7();
  await tx.insert(patientConditions).values({
    id: conditionId,
    patientId,
    description: `Condição ${tag}`,
    recordedBy: team.doctor.professionalId,
  });
  const medicationId = generateUuidV7();
  await tx.insert(patientMedications).values({
    id: medicationId,
    patientId,
    medicationName: `Medicamento ${tag}`,
    recordedByProfessionalId: team.doctor.professionalId,
  });
  const onboardingLinkId = generateUuidV7();
  await tx.insert(patientOnboardingLinks).values({
    id: onboardingLinkId,
    tokenHash: hashOnboardingToken(onboardingToken),
    createdByUserId: team.secretaryUserId,
    expectedName: `Paciente ${tag}`,
    expiresAt: new Date(Date.now() + 24 * 60 * 60_000),
  });
  const allergyReportId = generateUuidV7();
  await tx.insert(patientAllergyReports).values({
    id: allergyReportId,
    patientId,
    source: "ONBOARDING",
    onboardingLinkId,
    reportedText: `Relato ${tag}`,
  });
  return { patientId, allergyId, conditionId, medicationId, onboardingLinkId, allergyReportId };
}

async function insertVisit(
  tx: TenantTx,
  team: TeamRows,
  patientId: string,
): Promise<{
  readonly appointmentId: string;
  readonly encounterId: string;
  readonly psychologyEncounterId: string;
}> {
  const appointmentId = generateUuidV7();
  const start = new Date();
  await tx.insert(appointments).values({
    id: appointmentId,
    patientId,
    professionalId: team.doctor.professionalId,
    specialtyId: team.specialtyId,
    roomId: team.roomId,
    scheduledStart: start,
    scheduledEnd: new Date(start.getTime() + 30 * 60_000),
    createdBy: team.secretaryUserId,
  });
  const encounterId = generateUuidV7();
  await tx.insert(encounters).values({
    id: encounterId,
    appointmentId,
    patientId,
    professionalId: team.doctor.professionalId,
    specialtyId: team.specialtyId,
    roomId: team.roomId,
    queueNumber: `I${randomInt(1000)}`,
    checkedInBy: team.secretaryUserId,
  });
  const psychologyEncounterId = generateUuidV7();
  await tx.insert(encounters).values({
    id: psychologyEncounterId,
    patientId,
    professionalId: team.psychologist.professionalId,
    specialtyId: team.psychologySpecialtyId,
    roomId: team.roomId,
    queueNumber: `P${randomInt(1000)}`,
    checkedInBy: team.secretaryUserId,
    // Called today, so the waiting-room panel has something to show.
    status: "CALLED",
    calledAt: new Date(),
  });
  return { appointmentId, encounterId, psychologyEncounterId };
}

/** A pending invitation to join the clinic, for an email no account has. */
async function insertInvitation(tx: TenantTx, adminUserId: string, code: string): Promise<string> {
  const id = generateUuidV7();
  await tx.insert(clinicInvitations).values({
    id,
    email: `iso.convite.${suffix()}@clinicachang.local`,
    codeHash: hashInvitationCode(code),
    membership: { schemaVersion: 1, roles: ["SECRETARY"], professional: null },
    invitedBy: adminUserId,
    expiresAt: new Date(Date.now() + 72 * 60 * 60 * 1000),
  });
  return id;
}

function newTokens(verificationPrefix: string): ClinicGraphTokens {
  const block = (): string => randomBytes(2).toString("hex").toUpperCase();
  return {
    onboarding: randomBytes(32).toString("base64url"),
    consent: randomBytes(32).toString("base64url"),
    share: randomBytes(32).toString("base64url"),
    tvDevice: randomBytes(32).toString("base64url"),
    verificationCode: `${verificationPrefix}-${block()}-${block()}-${block()}`,
    invitation: generateInvitationCode(),
  };
}

/**
 * Writes, inside the clinic's scope as the app role, one row in every clinic table: team,
 * catalogue, schedule, patient chart, agenda, queue, signed medical and psychology records with
 * addendums, documents with their files and share link, consent, referral, template, exam order,
 * finance, blocks, TV device and audit trail. The suite's completeness check fails, naming the
 * table, when a clinic table is left without a row here.
 */
export async function buildClinicGraph(clinic: TestClinic): Promise<ClinicGraph> {
  const tag = `ISO${suffix().toUpperCase()}`;
  const [own] = await clinic.scope.run((tx) =>
    tx.select({ verificationPrefix: clinics.verificationPrefix }).from(clinics),
  );
  if (own === undefined) {
    throw new Error("The clinic's scope does not see its own clinic row.");
  }
  const tokens = newTokens(own.verificationPrefix);
  const rows = await clinic.scope.run(async (tx) => {
    const team = await insertTeam(tx, tag);
    const invitationId = await insertInvitation(tx, team.adminUserId, tokens.invitation);
    const [doctorAccount] = await tx
      .select({ email: users.email })
      .from(users)
      .where(eq(users.id, team.doctor.userId));
    const doctorEmail = doctorAccount?.email ?? "";
    const chart = await insertPatientChart(tx, tag, team, tokens.onboarding);
    const visit = await insertVisit(tx, team, chart.patientId);
    const paperwork = await insertPaperwork(tx, {
      clinicId: clinic.clinicId,
      tag,
      team,
      patientId: chart.patientId,
      appointmentId: visit.appointmentId,
      encounterId: visit.encounterId,
      tokens,
    });
    await recordAuditEvent(tx, {
      action: "PATIENT_VIEWED",
      resourceType: "patient",
      resourceId: chart.patientId,
      patientId: chart.patientId,
    });
    return { team, invitationId, doctorEmail, chart, visit, paperwork };
  });
  const { team, invitationId, doctorEmail, chart, visit, paperwork } = rows;
  const actors: ClinicGraphActors = {
    admin: staffActor(team.adminUserId, "ADMIN", null),
    secretary: staffActor(team.secretaryUserId, "SECRETARY", null),
    doctor: staffActor(team.doctor.userId, "DOCTOR", {
      id: team.doctor.professionalId,
      councilType: "CRM",
    }),
    psychologist: staffActor(team.psychologist.userId, "PSYCHOLOGIST", {
      id: team.psychologist.professionalId,
      councilType: "CRP",
    }),
  };

  // Reception pre-triage of the medical visit: an encounter_triages row and its TRIAGE measurements.
  await recordTriage(
    clinic.scope,
    actors.secretary,
    visit.encounterId,
    { chiefComplaint: `Motivo ${tag}`, vitalSigns: { heartRate: 80 } },
    GRAPH_CLIENT_META,
  );
  const record = await createClinicalRecord(
    clinic.scope,
    actors.doctor,
    {
      encounterId: visit.encounterId,
      subjective: `Queixa ${tag}`,
      // Signing writes the clinic's observations rows.
      vitalSigns: { bpSystolic: 120, bpDiastolic: 80 },
      specialtyPayload: { specialty: "CLINICA_GERAL", schemaVersion: 2, values: {} },
    },
    GRAPH_CLIENT_META,
  );
  // An image of the report (spec 04, D8), chosen for its PDF before the signature froze it.
  const [reportImage] = await clinic.scope.run((tx) =>
    tx
      .insert(clinicalRecordImages)
      .values({
        clinicalRecordId: record.id,
        patientId: chart.patientId,
        attachmentId: paperwork.attachmentId,
        position: 1,
        caption: `Legenda ${tag}`,
        includeInReport: true,
        addedByUserId: team.doctor.userId,
      })
      .returning({ id: clinicalRecordImages.id }),
  );
  if (reportImage === undefined) {
    throw new Error("The report image fixture returned no row.");
  }
  await signClinicalRecord(clinic.scope, actors.doctor, record.id, GRAPH_CLIENT_META);
  // A reasoned chart access (spec 03, D5): the clinic's chart_access_grants row.
  await grantChartAccess(
    clinic.scope,
    actors.psychologist,
    { patientId: chart.patientId, reasonCode: "CARE_COORDINATION" },
    GRAPH_CLIENT_META,
  );
  await addClinicalRecordAddendum(
    clinic.scope,
    actors.doctor,
    record.id,
    { reason: "Correção", content: `Adendo ${tag}` },
    GRAPH_CLIENT_META,
  );

  // An external lab result (spec 04, D4): an exam order and observations without an encounter (review N17).
  const externalResult = await recordExternalExamResult(
    clinic.scope,
    actors.doctor,
    chart.patientId,
    {
      examName: `Exame externo ${tag}`,
      collectedAt: "2026-11-30",
      values: [{ code: "FERRITIN", value: 120 }],
    },
    GRAPH_CLIENT_META,
  );
  const externalExamOrderId = externalResult.examOrder?.id;
  if (externalExamOrderId === undefined) {
    throw new Error("The external result created no exam order.");
  }

  // Immunotherapy applied by the doctor in a consultation of the patient: a course, two doses, one reaction.
  const immunotherapyEncounterId = generateUuidV7();
  await clinic.scope.run((tx) =>
    tx.insert(encounters).values({
      id: immunotherapyEncounterId,
      patientId: chart.patientId,
      professionalId: team.doctor.professionalId,
      specialtyId: team.specialtyId,
      roomId: team.roomId,
      queueNumber: `A${randomInt(1000)}`,
      checkedInBy: team.secretaryUserId,
      status: "IN_PROGRESS",
      calledAt: new Date(),
      startedAt: new Date(),
    }),
  );
  const course = await startImmunotherapyCourse(
    clinic.scope,
    actors.doctor,
    chart.patientId,
    {
      allergens: `Ácaros ${tag}`,
      manufacturer: `Fabricante ${tag}`,
      lotNumber: "ISO-1",
      concentration: "1:1000",
      phase: "INDUCTION",
      scheduleDescription: `Esquema ${tag}`,
      intervalDays: 7,
    },
    GRAPH_CLIENT_META,
  );
  const reactedDose = await recordImmunotherapyDose(
    clinic.scope,
    actors.doctor,
    course.id,
    { encounterId: immunotherapyEncounterId, doseMl: 0.1, arm: "LEFT" },
    GRAPH_CLIENT_META,
  );
  await recordImmunotherapyReaction(
    clinic.scope,
    actors.doctor,
    reactedDose.id,
    { grade: "LOCAL", detail: `Reação ${tag}` },
    GRAPH_CLIENT_META,
  );
  const pendingDose = await recordImmunotherapyDose(
    clinic.scope,
    actors.doctor,
    course.id,
    { encounterId: immunotherapyEncounterId, doseMl: 0.2, arm: "RIGHT" },
    GRAPH_CLIENT_META,
  );

  const psychologyRecord = await createPsychologyRecord(
    clinic.scope,
    actors.psychologist,
    chart.patientId,
    {
      encounterId: visit.psychologyEncounterId,
      content: {
        schemaVersion: 1,
        demandOrComplaint: `Demanda ${tag}`,
        sessionEvolution: `Evolução ${tag}`,
      },
    },
    GRAPH_CLIENT_META,
  );
  await signPsychologyRecord(
    clinic.scope,
    actors.psychologist,
    psychologyRecord.id,
    GRAPH_CLIENT_META,
  );
  await addPsychologyAddendum(
    clinic.scope,
    actors.psychologist,
    psychologyRecord.id,
    { content: `Adendo psicológico ${tag}` },
    GRAPH_CLIENT_META,
  );

  return {
    clinic,
    tag,
    tokens,
    actors,
    ids: {
      adminUserId: team.adminUserId,
      secretaryUserId: team.secretaryUserId,
      doctorUserId: team.doctor.userId,
      doctorProfessionalId: team.doctor.professionalId,
      psychologistUserId: team.psychologist.userId,
      psychologistProfessionalId: team.psychologist.professionalId,
      roomId: team.roomId,
      specialtyId: team.specialtyId,
      psychologySpecialtyId: team.psychologySpecialtyId,
      scheduleId: team.scheduleId,
      invitationId,
      doctorEmail,
      ...chart,
      ...visit,
      clinicalRecordId: record.id,
      psychologyRecordId: psychologyRecord.id,
      immunotherapyCourseId: course.id,
      immunotherapyDoseId: pendingDose.id,
      externalExamOrderId,
      reportImageId: reportImage.id,
      ...paperwork,
    },
  };
}
