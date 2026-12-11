import type {
  UltrasoundExamDefinition,
  UltrasoundMeasurement,
  UltrasoundRegion,
} from "../exam-definition";
import {
  TESTIS,
  ellipsoidDimensions,
  pampiniformVeinDiameter,
  sideMasculinePt,
  volumeFormula,
} from "./general-exam-measurements";
import type { Side } from "./general-exam-measurements";

/**
 * Ultrassonografia da Bolsa Escrotal, v1 (ticket 15): testes with their volumes (ellipsoid,
 * L × W × D × 0.523, as the spec fixes for every volume; Lambert's factor 0.71 is an alternative
 * Dra. Adalfa may prefer), epididymides, scrotal wall and spermatic cords with the largest
 * pampiniform vein (varicocele).
 *
 * Sources: AIUM Practice Parameter for the Performance of Scrotal Ultrasound Examinations;
 * Rumack & Levine, Diagnostic Ultrasound, 5th ed. (adult testis about 4 × 3 × 2.5 cm, 12–30 mL;
 * pampiniform veins > 2–3 mm suggest varicocele). PENDING CLINICAL VALIDATION (Dra. Adalfa):
 * phrases, ranges, the volume factor and the cut-offs quoted in the phrases.
 */

function testisRegion(side: Side): UltrasoundRegion {
  return {
    id: `${side}_testis`,
    labelPt: side === "right" ? "Testículo Direito" : "Testículo Esquerdo",
    normalPhrasePt:
      "Tópico, de forma, dimensões e contornos normais, com ecotextura homogênea e vascularização preservada ao Doppler.",
    alternativePhrasesPt: [
      "Microcalcificações esparsas no parênquima testicular.",
      "Nódulo hipoecogênico intratesticular, a esclarecer.",
      "Testículo de dimensões reduzidas.",
      "Testículo não caracterizado na bolsa escrotal.",
    ],
  };
}

function testisDimensions(side: Side): UltrasoundMeasurement[] {
  const labelPt = `Testículo ${sideMasculinePt(side)}`;
  return ellipsoidDimensions(TESTIS, {
    idPrefix: `${side}_testis`,
    labelPt,
    qualifierPt: labelPt,
    regionId: `${side}_testis`,
    groupId: null,
  });
}

export const SCROTAL_V1: UltrasoundExamDefinition = {
  key: "scrotal",
  version: 1,
  namePt: "Ultrassonografia da Bolsa Escrotal",
  applicableSex: "MALE",
  clinicalValidation: "PENDING",
  normalImpressionPt:
    "Exame ultrassonográfico da bolsa escrotal dentro dos limites da normalidade.",
  regions: [
    testisRegion("right"),
    testisRegion("left"),
    {
      id: "epididymides",
      labelPt: "Epidídimos",
      normalPhrasePt: "Epidídimos de dimensões e ecotextura normais.",
      alternativePhrasesPt: [
        "Imagem anecogênica na cabeça do epidídimo, compatível com cisto/espermatocele.",
        "Epidídimo aumentado e hipervascularizado ao Doppler, sugestivo de epididimite.",
      ],
    },
    {
      id: "scrotal_wall",
      labelPt: "Parede Escrotal e Túnica Vaginal",
      normalPhrasePt: "Parede escrotal de espessura normal. Ausência de líquido na túnica vaginal.",
      alternativePhrasesPt: [
        "Pequena hidrocele.",
        "Hidrocele volumosa.",
        "Espessamento difuso da parede escrotal.",
      ],
    },
    {
      id: "spermatic_cords",
      labelPt: "Cordões Espermáticos",
      normalPhrasePt:
        "Veias do plexo pampiniforme de calibre normal, sem refluxo à manobra de Valsalva.",
      alternativePhrasesPt: [
        "Ectasia das veias do plexo pampiniforme (calibre acima de 3 mm), com refluxo à manobra de Valsalva, compatível com varicocele.",
      ],
    },
  ],
  groups: [],
  measurements: [
    ...testisDimensions("right"),
    ...testisDimensions("left"),
    pampiniformVeinDiameter("right", "spermatic_cords"),
    pampiniformVeinDiameter("left", "spermatic_cords"),
  ],
  formulas: [
    volumeFormula("right_testis_volume", "Volume do testículo direito", "right_testis"),
    volumeFormula("left_testis_volume", "Volume do testículo esquerdo", "left_testis"),
  ],
  calculators: [],
  classifications: [],
};
