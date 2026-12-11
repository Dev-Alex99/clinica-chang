import type { AllergyCategory, AllergyVerification } from "@/db/schema/enums";

/** pt-BR labels of the allergy list, shared by the workspace, the prescription alert and the export. */
export const ALLERGY_CATEGORY_LABELS: Readonly<Record<AllergyCategory, string>> = {
  MEDICATION: "Medicamento",
  FOOD: "Alimento",
  ENVIRONMENTAL: "Ambiental",
  LATEX: "Látex",
  CONTRAST: "Contraste",
  INSECT: "Insetos (himenópteros)",
  OTHER: "Outro",
};

export const ALLERGY_VERIFICATION_LABELS: Readonly<Record<AllergyVerification, string>> = {
  CONFIRMED: "Confirmada",
  SUSPECTED: "Suspeita",
};
