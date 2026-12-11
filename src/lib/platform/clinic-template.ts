import { rooms, specialties } from "@/db/schema";
import type { RecordDomain, RoomType } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";

export interface SpecialtyTemplate {
  readonly code: string;
  readonly namePt: string;
  readonly recordDomain: RecordDomain;
  readonly payloadSchemaKey: string;
  readonly defaultDurationMin: number;
}

export interface RoomTemplate {
  readonly code: string;
  readonly namePt: string;
  readonly roomType: RoomType;
}

/**
 * Specialties every clinic starts with: clinic nº 1's catalog (spec 02, D15). The clinic's
 * administrator edits them afterwards in Configurações.
 */
export const SPECIALTY_TEMPLATE: readonly SpecialtyTemplate[] = [
  {
    code: "GENERAL_MEDICINE",
    namePt: "Clínica Geral",
    recordDomain: "MEDICAL",
    payloadSchemaKey: "general_medicine_v1",
    defaultDurationMin: 30,
  },
  {
    code: "PSYCHOLOGY",
    namePt: "Psicologia",
    recordDomain: "PSYCHOLOGY",
    payloadSchemaKey: "psychology_v1",
    defaultDurationMin: 50,
  },
  {
    code: "ALLERGY_IMMUNOLOGY",
    namePt: "Alergologia e Imunologia",
    recordDomain: "MEDICAL",
    payloadSchemaKey: "allergy_immunology_v1",
    defaultDurationMin: 40,
  },
  {
    code: "ULTRASOUND",
    namePt: "Ultrassonografia",
    recordDomain: "MEDICAL",
    payloadSchemaKey: "ultrasound_v1",
    defaultDurationMin: 30,
  },
];

/** Rooms every clinic starts with, the same as clinic nº 1's. */
export const ROOM_TEMPLATE: readonly RoomTemplate[] = [
  { code: "CONS-01", namePt: "Consultório 1", roomType: "GENERAL" },
  { code: "CONS-02", namePt: "Consultório 2", roomType: "GENERAL" },
  { code: "PSI-01", namePt: "Consultório 3 - Psicologia", roomType: "PSYCHOLOGY" },
  { code: "USG-01", namePt: "Sala de Ultrassom", roomType: "ULTRASOUND" },
];

/**
 * Writes the template specialties and rooms into the clinic of `tx`. Idempotent: a code the
 * clinic already has (even one its administrator edited) is left as it is.
 */
export async function seedClinicTemplate(tx: TenantTx): Promise<void> {
  await tx
    .insert(specialties)
    .values(
      SPECIALTY_TEMPLATE.map((item) => ({
        code: item.code,
        namePt: item.namePt,
        recordDomain: item.recordDomain,
        payloadSchemaKey: item.payloadSchemaKey,
        defaultDurationMin: item.defaultDurationMin,
      })),
    )
    .onConflictDoNothing({ target: [specialties.clinicId, specialties.code] });
  await tx
    .insert(rooms)
    .values(
      ROOM_TEMPLATE.map((item) => ({
        code: item.code,
        namePt: item.namePt,
        roomType: item.roomType,
      })),
    )
    .onConflictDoNothing({ target: [rooms.clinicId, rooms.code] });
}
