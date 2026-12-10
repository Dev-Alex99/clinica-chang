import { eq } from "drizzle-orm";
import { encounters, specialties } from "@/db/schema";
import type { DbOrTx } from "@/lib/audit/audit-service";
import { ClinicalValidationError } from "./clinical-errors";
import type { SpecialtyPayload } from "./clinical-schemas";
import { formKeyForPayloadSchemaKey } from "./specialty-form-key";

/**
 * Rejects (422) a prontuário payload whose form is not the one configured for the specialty of
 * its encounter. The prontuário never chooses its own form.
 */
export async function assertPayloadMatchesEncounterForm(
  tx: DbOrTx,
  encounterId: string,
  payload: SpecialtyPayload,
): Promise<void> {
  const [specialty] = await tx
    .select({ payloadSchemaKey: specialties.payloadSchemaKey })
    .from(encounters)
    .innerJoin(specialties, eq(encounters.specialtyId, specialties.id))
    .where(eq(encounters.id, encounterId))
    .limit(1);

  if (payload.specialty !== formKeyForPayloadSchemaKey(specialty?.payloadSchemaKey ?? null)) {
    throw new ClinicalValidationError(
      "O formulário clínico enviado não corresponde à especialidade do atendimento.",
    );
  }
}
