import { eq } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import {
  appointments,
  encounters,
  patients,
  professionals,
  rooms,
  specialties,
  users,
} from "@/db/schema";
import type { AppointmentType, EncounterPriority, EncounterStatus } from "@/db/schema/enums";
import type { TenantTx } from "@/db/tenant-scope";
import { formatAgeLabel } from "@/lib/patients/age-label";
import { selectQueueTriages } from "@/lib/triage/triage-read";
import type { QueueTriage } from "@/lib/triage/triage-read";

/** The reception note as a queue row shows it (spec 03, D4); the summary keeps it whole. */
export const QUEUE_RECEPTION_NOTE_MAX_LENGTH = 140;

export interface EncounterQueueItem {
  readonly id: string;
  readonly appointmentId: string | null;
  readonly patientId: string;
  readonly patientDisplayName: string;
  /** "42 anos", "6 meses": the patient's age on the clinic's calendar day. */
  readonly patientAgeLabel: string;
  /** The appointment's type, `WALK_IN` when the encounter has no appointment. */
  readonly appointmentType: AppointmentType;
  /** The appointment's reception note, cut to {@link QUEUE_RECEPTION_NOTE_MAX_LENGTH} characters. */
  readonly receptionNote: string | null;
  /** Reception pre-triage: first line of the complaint and the flags; always `null` for Psychology. */
  readonly triage: QueueTriage | null;
  readonly professionalId: string;
  readonly professionalName: string;
  readonly specialtyId: string;
  readonly specialtyCode: string;
  readonly specialtyName: string;
  readonly roomId: string;
  readonly roomCode: string;
  readonly roomName: string;
  readonly queueNumber: string;
  readonly priorityLevel: EncounterPriority;
  readonly status: EncounterStatus;
  readonly checkedInAt: Date;
  readonly calledAt: Date | null;
  readonly startedAt: Date | null;
  readonly finishedAt: Date | null;
  readonly checkedInBy: string;
  readonly version: number;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

/** The reception note as queue rows show it: trimmed, `null` when empty, cut to 140 characters. */
export function truncateReceptionNote(note: string | null): string | null {
  const trimmed = note?.trim() ?? "";
  if (trimmed.length === 0) {
    return null;
  }
  return trimmed.length <= QUEUE_RECEPTION_NOTE_MAX_LENGTH
    ? trimmed
    : `${trimmed.slice(0, QUEUE_RECEPTION_NOTE_MAX_LENGTH - 1)}…`;
}

/** The queue view of encounters matching `where`, with patient, professional, specialty and room names. */
export async function queryQueueItems(
  dbOrTx: TenantTx,
  where: SQL | undefined,
): Promise<EncounterQueueItem[]> {
  const now = new Date();
  const rows = await dbOrTx
    .select({
      encounter: encounters,
      patientFullName: patients.fullName,
      patientSocialName: patients.socialName,
      patientBirthDate: patients.birthDate,
      appointmentType: appointments.appointmentType,
      receptionNote: appointments.notesReception,
      professionalName: users.fullName,
      specialtyCode: specialties.code,
      specialtyName: specialties.namePt,
      specialtyDomain: specialties.recordDomain,
      roomCode: rooms.code,
      roomName: rooms.namePt,
    })
    .from(encounters)
    .innerJoin(patients, eq(encounters.patientId, patients.id))
    .innerJoin(professionals, eq(encounters.professionalId, professionals.id))
    .innerJoin(users, eq(professionals.userId, users.id))
    .innerJoin(specialties, eq(encounters.specialtyId, specialties.id))
    .innerJoin(rooms, eq(encounters.roomId, rooms.id))
    .leftJoin(appointments, eq(encounters.appointmentId, appointments.id))
    .where(where);
  const triages = await selectQueueTriages(
    dbOrTx,
    rows.filter((row) => row.specialtyDomain === "MEDICAL").map((row) => row.encounter.id),
  );

  return rows.map(({ encounter, ...row }) => ({
    id: encounter.id,
    appointmentId: encounter.appointmentId,
    patientId: encounter.patientId,
    patientDisplayName:
      row.patientSocialName !== null && row.patientSocialName.trim().length > 0
        ? row.patientSocialName
        : row.patientFullName,
    patientAgeLabel: formatAgeLabel(row.patientBirthDate, now),
    appointmentType: row.appointmentType ?? "WALK_IN",
    receptionNote: truncateReceptionNote(row.receptionNote),
    triage:
      row.specialtyDomain === "MEDICAL"
        ? (triages.get(encounter.id) ?? { recorded: false, chiefComplaintPreview: null, flags: [] })
        : null,
    professionalId: encounter.professionalId,
    professionalName: row.professionalName,
    specialtyId: encounter.specialtyId,
    specialtyCode: row.specialtyCode,
    specialtyName: row.specialtyName,
    roomId: encounter.roomId,
    roomCode: row.roomCode,
    roomName: row.roomName,
    queueNumber: encounter.queueNumber,
    priorityLevel: encounter.priorityLevel,
    status: encounter.status,
    checkedInAt: encounter.checkedInAt,
    calledAt: encounter.calledAt,
    startedAt: encounter.startedAt,
    finishedAt: encounter.finishedAt,
    checkedInBy: encounter.checkedInBy,
    version: encounter.version,
    createdAt: encounter.createdAt,
    updatedAt: encounter.updatedAt,
  }));
}
