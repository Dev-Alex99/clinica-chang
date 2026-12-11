import type { UltrasoundExamDefinition } from "../exam-definition";
import { UPPER_ABDOMEN_REGIONS } from "./abdomen-upper-v1";
import {
  abdominalAortaDiameter,
  commonBileDuctDiameter,
  gallbladderWallThickness,
  kidneyMeasurements,
  liverLength,
  portalVeinDiameter,
  spleenLength,
} from "./general-exam-measurements";
import { BLADDER_REGION, KIDNEYS_REGION } from "./urinary-tract-v1";

/**
 * Ultrassonografia de Abdome Total, v2 (ticket 15): the review of v1 (the template migrated from
 * before spec 04). It splits "Pâncreas e Baço" and "Rins e Bexiga" into one region per organ, adds
 * the aorta and the peritoneal cavity, and measures the liver, portal vein, gallbladder wall,
 * common bile duct, kidney parenchyma and aorta. v1 stays in the catalogue for the reports signed
 * with it.
 *
 * Sources: ACR–AIUM–SPR–SRU Practice Parameter for the Performance of an Ultrasound Examination
 * of the Abdomen and/or Retroperitoneum; Rumack & Levine, Diagnostic Ultrasound, 5th ed.
 * (abdominal aorta < 3 cm). PENDING CLINICAL VALIDATION (Dra. Adalfa): phrases and ranges.
 */

export const ABDOMEN_TOTAL_V2: UltrasoundExamDefinition = {
  key: "abdomen_total",
  version: 2,
  namePt: "Ultrassonografia de Abdome Total",
  applicableSex: null,
  clinicalValidation: "PENDING",
  normalImpressionPt: "Exame ultrassonográfico do abdome total dentro dos limites da normalidade.",
  regions: [
    ...UPPER_ABDOMEN_REGIONS,
    KIDNEYS_REGION,
    BLADDER_REGION,
    {
      id: "aorta",
      labelPt: "Aorta e Retroperitônio",
      normalPhrasePt:
        "Aorta abdominal de calibre normal. Retroperitônio sem linfonodomegalias caracterizáveis.",
      alternativePhrasesPt: [
        "Dilatação aneurismática da aorta abdominal infrarrenal (calibre ≥ 3,0 cm).",
        "Ateromatose parietal da aorta abdominal.",
        "Aorta e retroperitônio parcialmente avaliados devido à interposição gasosa.",
      ],
    },
    {
      id: "peritoneal_cavity",
      labelPt: "Cavidade Peritoneal",
      normalPhrasePt: "Ausência de líquido livre na cavidade peritoneal.",
      alternativePhrasesPt: [
        "Pequena quantidade de líquido livre na cavidade peritoneal.",
        "Ascite moderada.",
        "Ascite volumosa.",
      ],
    },
  ],
  groups: [],
  measurements: [
    liverLength("liver"),
    portalVeinDiameter("liver"),
    gallbladderWallThickness("biliary"),
    commonBileDuctDiameter("biliary"),
    spleenLength("spleen"),
    ...kidneyMeasurements("right", "kidneys"),
    ...kidneyMeasurements("left", "kidneys"),
    abdominalAortaDiameter("aorta"),
  ],
  formulas: [],
  calculators: [],
  classifications: [],
};
