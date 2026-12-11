import type { UltrasoundExamDefinition } from "@/lib/clinical/ultrasound/exam-definition";

/**
 * An ultrasound exam type that exists only in the tests (spec 04, D8: "a new type is only data"):
 * a repeatable lesion with three dimensions, its ellipsoid volume, a coded vascularity, a `points`
 * classification per lesion and a `categorical` one for the whole exam. `suffix` (upper-case hex) keeps its key and
 * observation codes unique per test file.
 */
export function testUltrasoundDefinition(suffix: string): UltrasoundExamDefinition {
  const dimension = (id: "length" | "width" | "depth", labelPt: string) => ({
    id: `lesion_${id}`,
    labelPt,
    codeDisplayPt: `Lesão de teste — ${labelPt}`,
    observationCode: `USG_T${suffix}_LESION_${id.toUpperCase()}`,
    ucum: "cm",
    decimals: 1,
    minPlausible: 0.1,
    maxPlausible: 20,
    qualifierPt: null,
    regionId: "lesions",
    groupId: "lesion",
  });
  const category = (code: string, labelPt: string, recommendationPt: string | null) => ({
    code,
    labelPt,
    descriptionPt: `Descrição de ${labelPt}`,
    recommendationPt,
  });
  return {
    key: `test_lesions_${suffix.toLowerCase()}`,
    version: 1,
    namePt: "Ultrassonografia de Teste — Lesões",
    applicableSex: null,
    clinicalValidation: "PENDING",
    normalImpressionPt: "Exame de teste sem alterações.",
    regions: [
      {
        id: "general",
        labelPt: "Avaliação Geral",
        normalPhrasePt: "Estruturas de aspecto habitual.",
        alternativePhrasesPt: ["Edema difuso do subcutâneo."],
      },
      {
        id: "lesions",
        labelPt: "Lesões",
        normalPhrasePt: "Ausência de lesões focais.",
        alternativePhrasesPt: ["Lesões focais descritas abaixo."],
      },
    ],
    groups: [{ id: "lesion", itemLabelPt: "Lesão", maxItems: 5 }],
    measurements: [
      dimension("length", "Comprimento"),
      dimension("width", "Largura"),
      dimension("depth", "Espessura"),
    ],
    formulas: [
      {
        id: "lesion_volume",
        labelPt: "Volume da lesão",
        ucum: "mL",
        groupId: "lesion",
        expression: {
          op: "round",
          decimals: 2,
          arg: {
            op: "product",
            args: [
              { op: "measurement", id: "lesion_length" },
              { op: "measurement", id: "lesion_width" },
              { op: "measurement", id: "lesion_depth" },
              { op: "constant", value: 0.523 },
            ],
          },
        },
      },
    ],
    codedFields: [
      {
        id: "lesion_vascularity",
        labelPt: "Vascularização ao Doppler",
        codeDisplayPt: "Lesão de teste — vascularização",
        observationCode: `USG_T${suffix}_LESION_VASCULARITY`,
        qualifierPt: null,
        regionId: "lesions",
        groupId: "lesion",
        options: [
          { code: "ABSENT", labelPt: "Ausente", normal: true },
          { code: "PRESENT", labelPt: "Presente", normal: false },
        ],
      },
    ],
    calculators: [],
    classifications: [
      {
        kind: "points",
        id: "lesion_score",
        labelPt: "Escore de teste",
        groupId: "lesion",
        descriptors: [
          {
            id: "composition",
            labelPt: "Composição",
            multiple: false,
            options: [
              { code: "CYSTIC", labelPt: "Cística", points: 0 },
              { code: "SOLID", labelPt: "Sólida", points: 2 },
            ],
          },
          {
            id: "foci",
            labelPt: "Focos ecogênicos",
            multiple: true,
            options: [
              { code: "NONE", labelPt: "Nenhum", points: 0 },
              { code: "MACRO", labelPt: "Macrocalcificações", points: 1 },
              { code: "PUNCTATE", labelPt: "Focos puntiformes", points: 3 },
            ],
          },
        ],
        thresholds: [
          { minPoints: 0, category: "L1" },
          { minPoints: 2, category: "L2" },
          { minPoints: 4, category: "L3" },
        ],
        categories: [
          category("L1", "Nível 1", null),
          category("L2", "Nível 2", "Seguimento em 12 meses."),
          category("L3", "Nível 3", "Punção aspirativa."),
        ],
      },
      {
        kind: "categorical",
        id: "overall",
        labelPt: "Classificação geral",
        groupId: null,
        categories: [
          category("G0", "Negativo", null),
          category("G1", "Achado benigno", "Controle clínico."),
        ],
      },
    ],
  };
}
