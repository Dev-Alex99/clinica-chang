import { eq } from "drizzle-orm";
import { encounters, patients, specialties } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";
import { ClinicalValidationError } from "./clinical-errors";
import { specialtyPayloadSchema } from "./clinical-schemas";
import type { SpecialtyPayload } from "./clinical-schemas";
import { formKeyForPayloadSchemaKey } from "./specialty-form-key";
import type { MedicalFormKey } from "./specialty-form-key";
import { ultrasoundExamDefinition } from "./ultrasound/exam-catalog";

/** The clinical form configured for the specialty of an encounter, or `null` if it has none. */
export async function encounterFormKey(
  tx: TenantTx,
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
 * An ultrasound report of an exam type restricted to one biological sex (obstetric) is refused
 * (422) for a patient of another sex (spec 04, D8).
 */
export async function assertPayloadMatchesEncounterForm(
  tx: TenantTx,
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
  if (payload.specialty === "ULTRASSONOGRAFIA" && payload.schemaVersion === 2) {
    const definition = ultrasoundExamDefinition(payload.values.examTemplateKey, payload.values.examTemplateVersion);
    if (definition !== undefined && definition.applicableSex !== null) {
      const [patient] = await tx
        .select({ biologicalSex: patients.biologicalSex })
        .from(encounters)
        .innerJoin(patients, eq(encounters.patientId, patients.id))
        .where(eq(encounters.id, encounterId))
        .limit(1);
      if (patient?.biologicalSex !== definition.applicableSex) {
        throw new ClinicalValidationError(
          `${definition.namePt} não se aplica ao sexo biológico registrado do paciente.`,
        );
      }
    }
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
