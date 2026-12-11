import { requireMapId } from "./seed-demo-support";
import type { DevDemoContext } from "./seed-staff";

export function getBahiaDateString(daysOffset = 0): string {
  const target = new Date(Date.now() + daysOffset * 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bahia",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(target);
}

export function bahiaTimestamp(dateStr: string, hhmm: string): Date {
  return new Date(`${dateStr}T${hhmm}:00-03:00`);
}

// Deterministic UUIDs for idempotent DEV-ONLY demo records (never seeded in production).
export const DEMO_IDS = {
  patients: {
    mariaClara: "10000000-0000-4000-8000-000000000001",
    antonioCarlos: "10000000-0000-4000-8000-000000000002",
    lucasAlmeida: "10000000-0000-4000-8000-000000000003",
    pedroHenrique: "10000000-0000-4000-8000-000000000004",
    camilaRibeiro: "10000000-0000-4000-8000-000000000005",
    rafaelNascimento: "10000000-0000-4000-8000-000000000006",
    julianaMendes: "10000000-0000-4000-8000-000000000007",
    marcosVinicius: "10000000-0000-4000-8000-000000000008",
  },
  allergies: {
    mariaDipirona: "11000000-0000-4000-8000-000000000001",
    antonioPenicilina: "11000000-0000-4000-8000-000000000002",
    pedroCamarao: "11000000-0000-4000-8000-000000000003",
    pedroPoeira: "11000000-0000-4000-8000-000000000004",
  },
  conditions: {
    antonioHipertensao: "12000000-0000-4000-8000-000000000001",
    pedroRinite: "12000000-0000-4000-8000-000000000002",
    camilaGravidez: "12000000-0000-4000-8000-000000000003",
    marcosHipertensao: "12000000-0000-4000-8000-000000000004",
  },
  appointments: {
    todayMarcosCompleted: "20000000-0000-4000-8000-000000000001",
    todayMariaCheckedIn: "20000000-0000-4000-8000-000000000002",
    todayRafaelCheckedIn: "20000000-0000-4000-8000-000000000003",
    todayPedroCheckedIn: "20000000-0000-4000-8000-000000000004",
    todayAntonioConfirmed: "20000000-0000-4000-8000-000000000005",
    todayMariaAllergyScheduled: "20000000-0000-4000-8000-000000000006",
    todayCamilaUsgCheckedIn: "20000000-0000-4000-8000-000000000007",
    todayJulianaUsgConfirmed: "20000000-0000-4000-8000-000000000008",
    todayAntonioUsgScheduled: "20000000-0000-4000-8000-000000000009",
    todayLucasPsiCheckedIn: "20000000-0000-4000-8000-000000000010",
    todayJulianaPsiCheckedIn: "20000000-0000-4000-8000-000000000011",
    todayRafaelPsiScheduled: "20000000-0000-4000-8000-000000000012",
    histAntonioCompleted: "20000000-0000-4000-8000-000000000013",
    histLucasCompleted: "20000000-0000-4000-8000-000000000014",
  },
  encounters: {
    todayMarcosFinished: "30000000-0000-4000-8000-000000000001",
    todayMariaInProgress: "30000000-0000-4000-8000-000000000002",
    todayRafaelWaiting: "30000000-0000-4000-8000-000000000003",
    todayPedroWaitingUrgent: "30000000-0000-4000-8000-000000000004",
    todayCamilaWaitingPriority: "30000000-0000-4000-8000-000000000005",
    todayLucasInProgress: "30000000-0000-4000-8000-000000000006",
    todayJulianaCalled: "30000000-0000-4000-8000-000000000007",
    histAntonioFinished: "30000000-0000-4000-8000-000000000008",
    histLucasFinished: "30000000-0000-4000-8000-000000000009",
  },
  clinicalRecords: {
    todayMarcosSigned: "40000000-0000-4000-8000-000000000001",
    histAntonioSigned: "40000000-0000-4000-8000-000000000002",
  },
  addendums: {
    todayMarcosAddendum: "41000000-0000-4000-8000-000000000001",
  },
  clinicalDocuments: {
    todayMarcosPrescription: "42000000-0000-4000-8000-000000000001",
  },
  psychologyRecords: {
    histLucasSigned: "50000000-0000-4000-8000-000000000001",
  },
  auditLogs: {
    patientCreated: "60000000-0000-4000-8000-000000000001",
    appointmentCreated: "60000000-0000-4000-8000-000000000002",
    encounterCheckedIn: "60000000-0000-4000-8000-000000000003",
    allergyRecorded: "60000000-0000-4000-8000-000000000004",
    clinicalRecordSigned: "60000000-0000-4000-8000-000000000005",
    addendumCreated: "60000000-0000-4000-8000-000000000006",
    documentCreated: "60000000-0000-4000-8000-000000000007",
    psychologyRecordSigned: "60000000-0000-4000-8000-000000000008",
  },
} as const;

/** Staff, specialty and room ids of clinic nº 1 that the demo rows point at. */
export interface DemoActors {
  readonly secretaryUserId: string;
  readonly drCarlosUserId: string;
  readonly draBeatrizUserId: string;
  readonly drCarlosProfId: string;
  readonly draMarianaProfId: string;
  readonly draBeatrizProfId: string;
  readonly specGeneralId: string;
  readonly specAllergyId: string;
  readonly specUltrasoundId: string;
  readonly specPsychologyId: string;
  readonly roomCons01Id: string;
  readonly roomUsg01Id: string;
  readonly roomPsi01Id: string;
}

/** Resolves the {@link DemoActors} from the seeded staff and catalog; throws if one is missing. */
export function resolveDemoActors(ctx: DevDemoContext): DemoActors {
  const secretaryUserId = requireMapId(
    ctx.userIdByEmail,
    "secretaria@clinicachang.local",
    "secretary user",
  );
  const drCarlosUserId = requireMapId(
    ctx.userIdByEmail,
    "admin.medico@clinicachang.local",
    "Dr. Carlos user",
  );
  const draBeatrizUserId = requireMapId(
    ctx.userIdByEmail,
    "psicologa@clinicachang.local",
    "Dra. Beatriz user",
  );

  const drCarlosProfId = requireMapId(
    ctx.profIdByEmail,
    "admin.medico@clinicachang.local",
    "Dr. Carlos professional",
  );
  const draMarianaProfId = requireMapId(
    ctx.profIdByEmail,
    "medico.usg@clinicachang.local",
    "Dra. Mariana professional",
  );
  const draBeatrizProfId = requireMapId(
    ctx.profIdByEmail,
    "psicologa@clinicachang.local",
    "Dra. Beatriz professional",
  );

  const specGeneralId = requireMapId(ctx.specialtyByCode, "GENERAL_MEDICINE", "specialty");
  const specAllergyId = requireMapId(ctx.specialtyByCode, "ALLERGY_IMMUNOLOGY", "specialty");
  const specUltrasoundId = requireMapId(ctx.specialtyByCode, "ULTRASOUND", "specialty");
  const specPsychologyId = requireMapId(ctx.specialtyByCode, "PSYCHOLOGY", "specialty");

  const roomCons01Id = requireMapId(ctx.roomByCode, "CONS-01", "room");
  const roomUsg01Id = requireMapId(ctx.roomByCode, "USG-01", "room");
  const roomPsi01Id = requireMapId(ctx.roomByCode, "PSI-01", "room");

  return {
    secretaryUserId,
    drCarlosUserId,
    draBeatrizUserId,
    drCarlosProfId,
    draMarianaProfId,
    draBeatrizProfId,
    specGeneralId,
    specAllergyId,
    specUltrasoundId,
    specPsychologyId,
    roomCons01Id,
    roomUsg01Id,
    roomPsi01Id,
  };
}

/** Demo days in America/Bahia: today and the two historical visits. */
export interface DemoDates {
  readonly todayBa: string;
  readonly hist14DaysAgoBa: string;
  readonly hist7DaysAgoBa: string;
}
