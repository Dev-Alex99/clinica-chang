import type { ClassificationDefinition } from "../classification";

/**
 * ACR BI-RADS final assessment categories as a `categorical` classification (spec 04, D8): ACR
 * BI-RADS® Manual v2025 (November 2025), whose assessment categories keep the structure of the 5th
 * edition (2013) atlas, with the two v2025 changes: category 0 split in "additional imaging
 * evaluation" and "prior imaging for comparison" (2024 FDA MQSA amendments), and the new category 6
 * management. Likelihoods of malignancy are the 5th edition's. The pt-BR wording is ours.
 * Pending clinical validation (Dra. Adalfa).
 */

const TISSUE_DIAGNOSIS = "Diagnóstico tecidual (biópsia).";

export function acrBiradsClassification(
  id: string,
  labelPt: string,
  groupId: string | null,
): ClassificationDefinition {
  return {
    kind: "categorical",
    id,
    labelPt,
    groupId,
    categories: [
      {
        code: "0",
        labelPt: "BI-RADS 0 — Incompleto: avaliação adicional",
        descriptionPt: "Avaliação incompleta: necessita avaliação adicional por imagem.",
        recommendationPt: "Avaliação adicional por imagem.",
      },
      {
        code: "0-PRIOR",
        labelPt: "BI-RADS 0 — Incompleto: exames anteriores",
        descriptionPt: "Avaliação incompleta: necessita exames anteriores para comparação.",
        recommendationPt: "Comparação com exames anteriores.",
      },
      {
        code: "1",
        labelPt: "BI-RADS 1 — Negativo",
        descriptionPt: "Negativo. Probabilidade de malignidade essencialmente 0%.",
        recommendationPt: "Rastreamento de rotina.",
      },
      {
        code: "2",
        labelPt: "BI-RADS 2 — Benigno",
        descriptionPt: "Achado benigno. Probabilidade de malignidade essencialmente 0%.",
        recommendationPt: "Rastreamento de rotina.",
      },
      {
        code: "3",
        labelPt: "BI-RADS 3 — Provavelmente benigno",
        descriptionPt: "Achado provavelmente benigno. Probabilidade de malignidade > 0% e ≤ 2%.",
        recommendationPt: "Seguimento de curto intervalo (6 meses) ou vigilância continuada.",
      },
      {
        code: "4",
        labelPt: "BI-RADS 4 — Suspeito",
        descriptionPt: "Achado suspeito. Probabilidade de malignidade > 2% e < 95%.",
        recommendationPt: TISSUE_DIAGNOSIS,
      },
      {
        code: "4A",
        labelPt: "BI-RADS 4A — Baixa suspeita",
        descriptionPt: "Baixa suspeição de malignidade. Probabilidade de malignidade > 2% e ≤ 10%.",
        recommendationPt: TISSUE_DIAGNOSIS,
      },
      {
        code: "4B",
        labelPt: "BI-RADS 4B — Suspeita moderada",
        descriptionPt:
          "Suspeição moderada de malignidade. Probabilidade de malignidade > 10% e ≤ 50%.",
        recommendationPt: TISSUE_DIAGNOSIS,
      },
      {
        code: "4C",
        labelPt: "BI-RADS 4C — Alta suspeita",
        descriptionPt: "Alta suspeição de malignidade. Probabilidade de malignidade > 50% e < 95%.",
        recommendationPt: TISSUE_DIAGNOSIS,
      },
      {
        code: "5",
        labelPt: "BI-RADS 5 — Altamente sugestivo de malignidade",
        descriptionPt: "Altamente sugestivo de malignidade. Probabilidade de malignidade ≥ 95%.",
        recommendationPt: TISSUE_DIAGNOSIS,
      },
      {
        code: "6",
        labelPt: "BI-RADS 6 — Malignidade comprovada por biópsia",
        descriptionPt: "Malignidade conhecida, comprovada por biópsia.",
        recommendationPt:
          "Seguimento clínico com cirurgião e/ou oncologista e terapia local definitiva (geralmente cirurgia), quando clinicamente apropriado.",
      },
    ],
  };
}
