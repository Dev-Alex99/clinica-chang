import type { ClassificationDefinition } from "../classification";

/**
 * O-RADS US risk stratification as a `categorical` classification (spec 04, D8): ACR O-RADS™
 * Ultrasound v2022, "Assessment Categories" and "Governing Concepts" (release date November 2022).
 * Risk ranges (IOTA model) and management are the ACR table's, summarised in pt-BR; the lexicon
 * descriptors that lead to each score stay with the doctor. Each lesion is classified on its own and
 * management follows the highest score (governing concept 3). Pending clinical validation
 * (Dra. Adalfa).
 */

export function acrOradsUsClassification(id: string, groupId: string): ClassificationDefinition {
  return {
    kind: "categorical",
    id,
    labelPt: "O-RADS US",
    groupId,
    categories: [
      {
        code: "0",
        labelPt: "O-RADS 0 — Avaliação incompleta",
        descriptionPt:
          "Características relevantes para a estratificação de risco não avaliáveis por fatores técnicos.",
        recommendationPt: "Repetir a ultrassonografia ou realizar ressonância magnética.",
      },
      {
        code: "1",
        labelPt: "O-RADS 1 — Ovário normal",
        descriptionPt:
          "Sem lesão ovariana ou cisto fisiológico: folículo (≤ 3 cm) ou corpo lúteo (tipicamente ≤ 3 cm).",
        recommendationPt: "Nenhuma conduta.",
      },
      {
        code: "2",
        labelPt: "O-RADS 2 — Quase certamente benigno",
        descriptionPt:
          "Risco de malignidade < 1%. Cisto simples, cisto unilocular liso não simples ou bilocular liso < 10 cm, ou lesão benigna típica (cisto hemorrágico, dermoide, endometrioma, cisto paraovariano, cisto de inclusão peritoneal, hidrossalpinge).",
        recommendationPt:
          "Conforme tamanho e status menopausal: nenhuma conduta ou ultrassonografia de controle (6 a 12 meses); lesões benignas típicas conforme a tabela de lesões benignas clássicas.",
      },
      {
        code: "3",
        labelPt: "O-RADS 3 — Baixo risco",
        descriptionPt:
          "Risco de malignidade de 1% a < 10%. Ex.: cisto uni ou bilocular liso ≥ 10 cm, cisto unilocular irregular, cisto multilocular liso < 10 cm com escore de cor < 4, lesão sólida lisa com escore de cor 1.",
        recommendationPt:
          "Se não for ressecada, considerar ultrassonografia de controle em até 6 meses; se sólida, considerar especialista em ultrassonografia ou ressonância magnética (O-RADS RM). Acompanhamento com ginecologista.",
      },
      {
        code: "4",
        labelPt: "O-RADS 4 — Risco intermediário",
        descriptionPt:
          "Risco de malignidade de 10% a < 50%. Ex.: cisto multilocular sem componente sólido irregular ou com escore de cor 4, cisto com componente sólido, lesão sólida não sombreada lisa com escore de cor 2–3.",
        recommendationPt:
          "Especialista em ultrassonografia, ressonância magnética (O-RADS RM) ou protocolo do ginecologista oncológico. Ginecologista com interconsulta do ginecologista oncológico, ou somente ginecologista oncológico.",
      },
      {
        code: "5",
        labelPt: "O-RADS 5 — Alto risco",
        descriptionPt:
          "Risco de malignidade ≥ 50%. Ex.: cisto unilocular com ≥ 4 projeções papilares, cisto bi ou multilocular com componente sólido e escore de cor 3–4, lesão sólida irregular, ascite e/ou nódulos peritoneais.",
        recommendationPt: "Conduta conforme protocolo do ginecologista oncológico.",
      },
    ],
  };
}
