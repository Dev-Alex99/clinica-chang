import type { MedicalFormKey } from "../specialty-form-key";
import { GENERAL_MEDICINE_V2 } from "./definitions/general-medicine-v2";
import { GYNECOLOGY_OBSTETRICS_V1 } from "./definitions/gynecology-obstetrics-v1";
import { PEDIATRICS_V1 } from "./definitions/pediatrics-v1";
import { PEDIATRICS_V2 } from "./definitions/pediatrics-v2";
import type { FormDefinition } from "./form-definition";

/**
 * Every published form definition (spec 04, D5; ADR 0005), old versions included: a prontuário
 * keeps the version it was created with, and signed ones are read and exported with it.
 */
export const FORM_DEFINITIONS: readonly FormDefinition[] = [
  GENERAL_MEDICINE_V2,
  GYNECOLOGY_OBSTETRICS_V1,
  PEDIATRICS_V1,
  PEDIATRICS_V2,
];

/**
 * The version a new prontuário of each form takes. A form missing here still uses its
 * own payload (Alergologia v2 and USG v1 have their own widgets, spec 04 D5/D7).
 */
export const CURRENT_FORM_DEFINITIONS: Readonly<Partial<Record<MedicalFormKey, FormDefinition>>> = {
  CLINICA_GERAL: GENERAL_MEDICINE_V2,
  GINECOLOGIA_OBSTETRICIA: GYNECOLOGY_OBSTETRICS_V1,
  PEDIATRIA: PEDIATRICS_V2,
};

/** The definition a payload version was written with, or `null` for one not written by the form engine. */
export function formDefinitionFor(specialty: string, schemaVersion: number): FormDefinition | null {
  return (
    FORM_DEFINITIONS.find(
      (definition) => definition.key === specialty && definition.version === schemaVersion,
    ) ?? null
  );
}
