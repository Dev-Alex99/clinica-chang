import { and, eq } from "drizzle-orm";
import { isValidCpf } from "../lib/validators/br";
import type { ClinicId } from "./clinic-id";
import { encounters, patients, rooms, specialties } from "./schema";
import type { BiologicalSex } from "./schema";
import type { TenantTx } from "./tenant-scope";

/** A fictitious patient the dev seed checks in today, waiting for the multi-clinic doctor. */
export interface DemoQueuePatient {
  readonly patientId: string;
  readonly encounterId: string;
  readonly fullName: string;
  /** Digits only. */
  readonly cpf: string;
  readonly birthDate: string;
  readonly biologicalSex: BiologicalSex;
  readonly phone: string;
  readonly queueNumber: string;
}

/**
 * Waiting for the multi-clinic doctor in clinic nº 1 only. Fixed, so the multi-clinic E2E can
 * search for this patient and paste this encounter's URL from the other clinic.
 */
export const CLINIC_CHANG_QUEUE_PATIENT: DemoQueuePatient = {
  patientId: "70000000-0000-4000-8000-000000000001",
  encounterId: "71000000-0000-4000-8000-000000000001",
  fullName: "Teresa Cristina Lopes Andrade",
  cpf: "31864592737",
  birthDate: "1979-04-18",
  biologicalSex: "FEMALE",
  phone: "73991234501",
  queueNumber: "CG-101",
};

/** Waiting for the multi-clinic doctor in the demo clinic only. */
export const DEMO_CLINIC_QUEUE_PATIENT: DemoQueuePatient = {
  patientId: "70000000-0000-4000-8000-000000000002",
  encounterId: "71000000-0000-4000-8000-000000000002",
  fullName: "Gilberto Prates Nogueira",
  cpf: "57290318404",
  birthDate: "1964-09-02",
  biologicalSex: "MALE",
  phone: "73991234502",
  queueNumber: "CG-201",
};

export interface DemoQueueStaff {
  readonly professionalId: string;
  /** Account recorded as the patient's registrar and the one who checked them in. */
  readonly userId: string;
}

/**
 * Registers `patient` in the clinic of `tx` and checks them in now for Clínica Geral in
 * CONS-01, waiting for `staff.professionalId`. Idempotent: rows that already exist are kept.
 */
export async function seedWaitingPatient(
  tx: TenantTx,
  clinicId: ClinicId,
  patient: DemoQueuePatient,
  staff: DemoQueueStaff,
): Promise<void> {
  if (!isValidCpf(patient.cpf)) {
    throw new Error(`Invalid demo queue patient CPF for ${patient.patientId}`);
  }
  // The owner bypasses RLS, so every read names the clinic.
  const [generalMedicine] = await tx
    .select({ id: specialties.id })
    .from(specialties)
    .where(and(eq(specialties.clinicId, clinicId), eq(specialties.code, "GENERAL_MEDICINE")));
  const [room] = await tx
    .select({ id: rooms.id })
    .from(rooms)
    .where(and(eq(rooms.clinicId, clinicId), eq(rooms.code, "CONS-01")));
  if (generalMedicine === undefined || room === undefined) {
    throw new Error("Template GENERAL_MEDICINE specialty or CONS-01 room not found");
  }

  await tx
    .insert(patients)
    .values({
      id: patient.patientId,
      cpf: patient.cpf,
      fullName: patient.fullName,
      birthDate: patient.birthDate,
      biologicalSex: patient.biologicalSex,
      phone: patient.phone,
      createdBy: staff.userId,
    })
    .onConflictDoNothing();
  await tx
    .insert(encounters)
    .values({
      id: patient.encounterId,
      patientId: patient.patientId,
      professionalId: staff.professionalId,
      specialtyId: generalMedicine.id,
      roomId: room.id,
      queueNumber: patient.queueNumber,
      checkedInBy: staff.userId,
    })
    .onConflictDoNothing();
}
