import { eq } from "drizzle-orm";
import { encounters, specialties } from "@/db/schema";
import type { DbOrTx } from "@/lib/audit/audit-service";
import { ClinicalValidationError } from "./clinical-errors";
import { specialtyPayloadSchema } from "./clinical-schemas";
import type { SpecialtyPayload } from "./clinical-schemas";
import { formKeyForPayloadSchemaKey } from "./specialty-form-key";
import type { MedicalFormKey } from "./specialty-form-key";

/** The clinical form configured for the specialty of an encounter, or `null` if it has none. */
export async function encounterFormKey(
  tx: DbOrTx,
  encounterId: string,
): Promise<MedicalFormKey | null> {
  const [specialty] = await tx
    .select({ payloadSchemaKey: specialties.payloadSchemaKey })
    .from(encounters)
    .innerJoin(specialties, eq(encounters.specialtyId, specialties.id))
    .where(eq(encounters.id, encounterId))
    .limit(1);
  return formKeyForPayloadSchemaKey(specialty?.payloadSchemaKey ?? null);
}

/**
 * Rejects (422 `SPECIALTY_FORM_MISMATCH`) a prontuário payload whose form is not the one
 * configured for the specialty of its encounter. The prontuário never chooses its own form.
 */
export async function assertPayloadMatchesEncounterForm(
  tx: DbOrTx,
  encounterId: string,
  payload: SpecialtyPayload,
): Promise<void> {
  if (payload.specialty !== (await encounterFormKey(tx, encounterId))) {
    throw new ClinicalValidationError(
      "O formulário clínico enviado não corresponde à especialidade do atendimento.",
      undefined,
      "SPECIALTY_FORM_MISMATCH",
    );
  }
}

/** A stored `specialty_payload`, validated on read (CODING_STANDARDS §2.3). */
export function parsePersistedSpecialtyPayload(rawPayload: Record<string, unknown>): SpecialtyPayload {
  const parsed = specialtyPayloadSchema.safeParse(rawPayload);
  if (!parsed.success) {
    throw new ClinicalValidationError(
      "Payload estruturado da especialidade corrompido ou incompatível.",
      "Stored specialty_payload failed Zod validation on read",
    );
  }
  return parsed.data;
}
