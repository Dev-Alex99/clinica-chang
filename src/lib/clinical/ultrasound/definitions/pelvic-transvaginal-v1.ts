import type { UltrasoundExamDefinition } from "../exam-definition";
import {
  ADNEXA_REGION,
  ENDOMETRIUM_REGION,
  OVARY_REGIONS,
  PELVIC_FORMULAS,
  PELVIC_MEASUREMENTS,
  UTERUS_REGION,
} from "./pelvic-transabdominal-v1";

/**
 * Ultrassonografia Transvaginal, v1 (ticket 15): the transabdominal pelvic exam's regions,
 * measurements and volumes, without the bladder (examined empty).
 *
 * Sources: as the transabdominal pelvic exam (AIUM–ACR–ACOG–SMFM–SRU Practice Parameter for the
 * Female Pelvis; Rumack & Levine, 5th ed.). PENDING CLINICAL VALIDATION (Dra. Adalfa).
 */

export const PELVIC_TRANSVAGINAL_V1: UltrasoundExamDefinition = {
  key: "pelvic_transvaginal",
  version: 1,
  namePt: "Ultrassonografia Transvaginal",
  applicableSex: "FEMALE",
  clinicalValidation: "PENDING",
  normalImpressionPt: "Exame ultrassonográfico transvaginal dentro dos limites da normalidade.",
  regions: [UTERUS_REGION, ENDOMETRIUM_REGION, ...OVARY_REGIONS, ADNEXA_REGION],
  groups: [],
  measurements: [...PELVIC_MEASUREMENTS],
  formulas: [...PELVIC_FORMULAS],
  calculators: [],
  classifications: [],
};
