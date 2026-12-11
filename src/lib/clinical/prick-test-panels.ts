/**
 * The prick test panels of Alergologia v2 (spec 04, D7): repository data, like the form
 * definitions. Choosing a panel puts its allergens in the grid; the doctor may still add or remove
 * rows. Each allergen name becomes the `qualifier` of its `PRICK_WHEAL_MM` observation, so a name
 * never changes once shipped (a renamed allergen would split its series).
 *
 * Pendente de validação clínica (Dra. Adalfa): the allergens of the default panels.
 */

export const PRICK_TEST_PANEL_KEYS = ["AEROALLERGENS_STANDARD", "FOODS", "CUSTOM"] as const;
export type PrickTestPanelKey = (typeof PRICK_TEST_PANEL_KEYS)[number];

export interface PrickTestPanel {
  readonly labelPt: string;
  readonly allergens: readonly string[];
}

export const PRICK_TEST_PANELS: Readonly<Record<PrickTestPanelKey, PrickTestPanel>> = {
  AEROALLERGENS_STANDARD: {
    labelPt: "Aeroalérgenos padrão",
    allergens: [
      "Dermatophagoides pteronyssinus",
      "Dermatophagoides farinae",
      "Blomia tropicalis",
      "Blattella germanica",
      "Periplaneta americana",
      "Epitélio de cão",
      "Epitélio de gato",
      "Alternaria alternata",
      "Aspergillus fumigatus",
      "Penicillium notatum",
      "Lolium perenne",
    ],
  },
  FOODS: {
    labelPt: "Alimentos",
    allergens: [
      "Leite de vaca",
      "Clara de ovo",
      "Gema de ovo",
      "Trigo",
      "Soja",
      "Amendoim",
      "Peixe",
      "Camarão",
      "Castanha de caju",
    ],
  },
  CUSTOM: {
    labelPt: "Personalizado",
    allergens: [],
  },
};
