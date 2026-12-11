import { eq } from "drizzle-orm";
import { encounters, patients, specialties } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";
import type { PatientChart } from "./chart-access";
import { ClinicalValidationError } from "./clinical-errors";
import { specialtyPayloadSchema } from "./clinical-schemas";
import type { SpecialtyPayload } from "./clinical-schemas";
import { formPatientContext } from "./forms/form-definition";
import type { FormPatientContext } from "./forms/form-definition";
import { formHistoryPrefill } from "./forms/form-history-service";
import { formValuesSchema } from "./forms/form-payload-schema";
import { formDefinitionFor } from "./forms/form-registry";
import { formKeyForPayloadSchemaKey } from "./specialty-form-key";
import type { MedicalFormKey } from "./specialty-form-key";
import { ultrasoundExamDefinition } from "./ultrasound/exam-catalog";
import { isFormEnginePayload } from "./versioned-payload";
import { isUnderTwoYearsOld } from "./vital-sign-codes";

function todayInBahia(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bahia" }).format(new Date());
}

/** The clinical form configured for the specialty of an encounter, or `null` if it has none. */
export async function encounterFormKey(
  tx: TenantTx,
  encounterId: string,
): Promise<MedicalFormKey | null> {
  return (await encounterForm(tx, encounterId)).formKey;
}

async function encounterForm(
  tx: TenantTx,
  encounterId: string,
): Promise<{
  readonly formKey: MedicalFormKey | null;
  readonly patient: FormPatientContext | null;
  readonly birthDate: string | null;
}> {
  const [row] = await tx
    .select({
      payloadSchemaKey: specialties.payloadSchemaKey,
      birthDate: patients.birthDate,
      biologicalSex: patients.biologicalSex,
    })
    .from(encounters)
    .innerJoin(specialties, eq(encounters.specialtyId, specialties.id))
    .innerJoin(patients, eq(encounters.patientId, patients.id))
    .where(eq(encounters.id, encounterId))
    .limit(1);
  return {
    formKey: formKeyForPayloadSchemaKey(row?.payloadSchemaKey ?? null),
    patient: row === undefined ? null : formPatientContext(row.birthDate, row.biologicalSex, new Date()),
    birthDate: row?.birthDate ?? null,
  };
}

/**
 * Rejects (422 `SPECIALTY_FORM_MISMATCH`) a prontuário payload whose form is not the one
 * configured for the specialty of its encounter. The prontuário never chooses its own form.
 * A form-engine payload is also checked against the patient (spec 04, D5): a value in a field
 * that does not apply to their age or sex is refused (422), and so is an ultrasound report of an
 * exam type restricted to another biological sex (obstetric; spec 04, D8). Given the record's
 * `vitalSigns`, a head circumference after the second birthday is refused too (spec 04, D6): the
 * vital signs card and the triage ask it only before. Answers the patient it checked against.
 */
export async function assertPayloadMatchesEncounterForm(
  tx: TenantTx,
  encounterId: string,
  payload: SpecialtyPayload,
  vitalSigns: Readonly<Record<string, unknown>> | null = null,
): Promise<FormPatientContext | null> {
  const { formKey, patient, birthDate } = await encounterForm(tx, encounterId);
  if (payload.specialty !== formKey) {
    throw new ClinicalValidationError(
      "O formulário clínico enviado não corresponde à especialidade do atendimento.",
      undefined,
      "SPECIALTY_FORM_MISMATCH",
    );
  }
  const definition = isFormEnginePayload(payload) ? formDefinitionFor(payload.specialty, payload.schemaVersion) : null;
  if (definition !== null && patient !== null) {
    const checked = formValuesSchema(definition, patient).safeParse("values" in payload ? payload.values : {});
    if (!checked.success) {
      const [issue] = checked.error.issues;
      const field = issue?.path.join(".") ?? "";
      throw new ClinicalValidationError(
        `${issue?.message ?? "Formulário clínico inválido."}${field.length > 0 ? ` (campo: ${field})` : ""}`,
        "Form values do not apply to the patient",
      );
    }
  }
  if (payload.specialty === "ULTRASSONOGRAFIA" && payload.schemaVersion === 2) {
    const exam = ultrasoundExamDefinition(payload.values.examTemplateKey, payload.values.examTemplateVersion);
    if (exam !== undefined && exam.applicableSex !== null && patient?.sex !== exam.applicableSex) {
      throw new ClinicalValidationError(`${exam.namePt} não se aplica ao sexo biológico registrado do paciente.`);
    }
  }
  if (
    typeof vitalSigns?.["headCircumferenceCm"] === "number" &&
    birthDate !== null &&
    !isUnderTwoYearsOld(birthDate, todayInBahia())
  ) {
    throw new ClinicalValidationError(
      "Perímetro cefálico só é registrado até os 2 anos de idade.",
      "Head circumference after the second birthday",
    );
  }
  return patient;
}

/**
 * The payload a new prontuário is stored with: checked as {@link assertPayloadMatchesEncounterForm}
 * does, with each history field the doctor left empty preloaded from the patient's current value
 * (spec 04, OD5). Reads through the open chart of the encounter's patient.
 */
export async function newRecordSpecialtyPayload(
  tx: TenantTx,
  chart: PatientChart,
  encounterId: string,
  payload: SpecialtyPayload,
): Promise<SpecialtyPayload> {
  const patient = await assertPayloadMatchesEncounterForm(tx, encounterId, payload);
  if (!isFormEnginePayload(payload)) {
    return payload;
  }
  const definition = formDefinitionFor(payload.specialty, payload.schemaVersion);
  if (definition === null) {
    return payload;
  }
  const prefill = await formHistoryPrefill(tx, chart, definition, patient ?? undefined);
  return { ...payload, values: { ...prefill, ...payload.values } };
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
