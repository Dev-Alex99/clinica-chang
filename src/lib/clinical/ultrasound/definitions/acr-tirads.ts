import type { PointsClassification } from "../classification";

/**
 * ACR TI-RADS as a `points` classification (spec 04, D8), transcribed from the ACR TI-RADS chart of
 * the white paper: Tessler FN et al., "ACR Thyroid Imaging, Reporting and Data System (TI-RADS):
 * White Paper of the ACR TI-RADS Committee", J Am Coll Radiol 2017;14:587-595. Points, levels, FNA
 * and follow-up size thresholds and follow-up intervals are the paper's; the pt-BR wording is ours.
 * Pending clinical validation (Dra. Adalfa).
 *
 * Two deliberate readings of the chart, documented in docs/02 §2.5:
 * - The chart has no level for 1 point (the paper: "all other nodules merit at least two points");
 *   a 1-point total maps to TR1, the level below 2 points.
 * - "Spongiform: do not add further points for other categories" (chart footnote): the option ends
 *   the scoring (`endsScoring`), so a spongiform nodule totals 0 points, TR1, whatever else is
 *   answered. Pending clinical validation of this cut-off (Dra. Adalfa).
 */

export function acrTiradsClassification(id: string, groupId: string): PointsClassification {
  return {
    kind: "points",
    id,
    labelPt: "ACR TI-RADS",
    groupId,
    descriptors: [
      {
        id: "composition",
        labelPt: "Composição",
        multiple: false,
        options: [
          { code: "CYSTIC", labelPt: "Cístico ou quase completamente cístico", points: 0 },
          {
            code: "SPONGIFORM",
            labelPt: "Espongiforme (não somar pontos das demais categorias)",
            points: 0,
            endsScoring: true,
          },
          { code: "MIXED", labelPt: "Misto cístico e sólido", points: 1 },
          { code: "SOLID", labelPt: "Sólido ou quase completamente sólido", points: 2 },
          { code: "INDETERMINATE", labelPt: "Não determinável por calcificação", points: 2 },
        ],
      },
      {
        id: "echogenicity",
        labelPt: "Ecogenicidade",
        multiple: false,
        options: [
          { code: "ANECHOIC", labelPt: "Anecoico", points: 0 },
          { code: "HYPER_ISO", labelPt: "Hiperecoico ou isoecoico", points: 1 },
          { code: "HYPO", labelPt: "Hipoecoico", points: 2 },
          { code: "VERY_HYPO", labelPt: "Muito hipoecoico", points: 3 },
          { code: "INDETERMINATE", labelPt: "Não determinável", points: 1 },
        ],
      },
      {
        id: "shape",
        labelPt: "Forma",
        multiple: false,
        options: [
          { code: "WIDER", labelPt: "Mais largo que alto", points: 0 },
          { code: "TALLER", labelPt: "Mais alto que largo", points: 3 },
        ],
      },
      {
        id: "margin",
        labelPt: "Margem",
        multiple: false,
        options: [
          { code: "SMOOTH", labelPt: "Lisa", points: 0 },
          { code: "ILL_DEFINED", labelPt: "Mal definida", points: 0 },
          { code: "LOBULATED_IRREGULAR", labelPt: "Lobulada ou irregular", points: 2 },
          { code: "EXTRATHYROIDAL", labelPt: "Extensão extratireoidiana", points: 3 },
          { code: "INDETERMINATE", labelPt: "Não determinável", points: 0 },
        ],
      },
      {
        id: "echogenic_foci",
        labelPt: "Focos ecogênicos",
        multiple: true,
        options: [
          {
            code: "NONE_COMET_TAIL",
            labelPt: "Nenhum ou artefatos em cauda de cometa grandes",
            points: 0,
          },
          { code: "MACRO", labelPt: "Macrocalcificações", points: 1 },
          { code: "PERIPHERAL", labelPt: "Calcificações periféricas (em anel)", points: 2 },
          { code: "PUNCTATE", labelPt: "Focos ecogênicos puntiformes", points: 3 },
        ],
      },
    ],
    thresholds: [
      { minPoints: 0, category: "TR1" },
      { minPoints: 2, category: "TR2" },
      { minPoints: 3, category: "TR3" },
      { minPoints: 4, category: "TR4" },
      { minPoints: 7, category: "TR5" },
    ],
    categories: [
      {
        code: "TR1",
        labelPt: "TR1 — Benigno",
        descriptionPt:
          "0 ponto (ACR TI-RADS 2017); um total de 1 ponto também fica em TR1. Inclui nódulos espongiformes e císticos anecoicos.",
        recommendationPt: "Sem indicação de PAAF.",
      },
      {
        code: "TR2",
        labelPt: "TR2 — Não suspeito",
        descriptionPt: "2 pontos (ACR TI-RADS 2017).",
        recommendationPt: "Sem indicação de PAAF.",
      },
      {
        code: "TR3",
        labelPt: "TR3 — Levemente suspeito",
        descriptionPt: "3 pontos (ACR TI-RADS 2017).",
        recommendationPt:
          "PAAF se ≥ 2,5 cm. Seguimento ultrassonográfico se ≥ 1,5 cm, em 1, 3 e 5 anos.",
      },
      {
        code: "TR4",
        labelPt: "TR4 — Moderadamente suspeito",
        descriptionPt: "4 a 6 pontos (ACR TI-RADS 2017).",
        recommendationPt:
          "PAAF se ≥ 1,5 cm. Seguimento ultrassonográfico se ≥ 1,0 cm, em 1, 2, 3 e 5 anos.",
      },
      {
        code: "TR5",
        labelPt: "TR5 — Altamente suspeito",
        descriptionPt: "7 pontos ou mais (ACR TI-RADS 2017).",
        recommendationPt:
          "PAAF se ≥ 1,0 cm. Seguimento ultrassonográfico se ≥ 0,5 cm, anual por até 5 anos.",
      },
    ],
  };
}
