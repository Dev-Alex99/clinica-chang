import { eq } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import { patients, professionals, rooms, specialties } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";

export type ClinicReference = "patient" | "professional" | "specialty" | "room";

/** Ids an appointment or encounter points at; `undefined`/`null` means "not referenced". */
export interface ClinicReferences {
  readonly patientId?: string | undefined;
  readonly professionalId?: string | undefined;
  readonly specialtyId?: string | undefined;
  readonly roomId?: string | null | undefined;
}

export const CLINIC_REFERENCE_NOT_FOUND_PT_BR: Readonly<Record<ClinicReference, string>> = {
  patient: "Paciente não encontrado.",
  professional: "Profissional não encontrado.",
  specialty: "Especialidade não encontrada.",
  room: "Consultório não encontrado.",
};

interface ReferencedTable {
  readonly reference: ClinicReference;
  readonly id: string | null | undefined;
  readonly table: PgTable;
  readonly idColumn: PgColumn;
}

/**
 * The first referenced row that does not exist in the transaction's clinic, or `null` when all do.
 * Foreign keys ignore RLS, so without this check an appointment of clinic A could point at a
 * patient, room or professional of clinic B; under the scope's RLS those rows simply are not there.
 */
export async function findMissingClinicReference(
  tx: TenantTx,
  references: ClinicReferences,
): Promise<ClinicReference | null> {
  const referenced: readonly ReferencedTable[] = [
    { reference: "patient", id: references.patientId, table: patients, idColumn: patients.id },
    {
      reference: "professional",
      id: references.professionalId,
      table: professionals,
      idColumn: professionals.id,
    },
    {
      reference: "specialty",
      id: references.specialtyId,
      table: specialties,
      idColumn: specialties.id,
    },
    { reference: "room", id: references.roomId, table: rooms, idColumn: rooms.id },
  ];

  for (const { reference, id, table, idColumn } of referenced) {
    if (id === undefined || id === null) {
      continue;
    }
    const [row] = await tx.select({ id: idColumn }).from(table).where(eq(idColumn, id)).limit(1);
    if (row === undefined) {
      return reference;
    }
  }
  return null;
}
