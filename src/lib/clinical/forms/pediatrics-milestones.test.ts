import { describe, expect, it } from "vitest";
import { createDefaultSpecialtyPayload } from "../specialty-form-key";
import { allFields, isVisibleFor } from "./form-definition";
import type { FormDefinition } from "./form-definition";
import { formDefinitionFor } from "./form-registry";

/**
 * Pediatria v2 (T-PED-3): the developmental milestones of the Caderneta da Criança, Ministério da
 * Saúde, 6ª edição (2024), "Marcos do Desenvolvimento", printed pages 81 to 85
 * (https://bvsms.saude.gov.br/bvs/publicacoes/caderneta_crianca_menino_6ed.pdf). The expected
 * bands below were read off the coloured columns of those pages, not from the code.
 */

/** Days of `months` completed months, as the age bands count them. */
function monthsToDays(months: number): number {
  return Math.floor((months * 365.25) / 12);
}

/** The labels of every milestone shown for a child of `ageDays`. */
function milestonesShownAt(definition: FormDefinition, ageDays: number): string[] {
  const development = definition.sections.find((section) => section.id === "development");
  if (
    development === undefined ||
    !isVisibleFor(development.visibility, { ageDays, sex: "MALE" })
  ) {
    return [];
  }
  return allFields(development.fields).flatMap((field) =>
    field.kind === "checklist" && isVisibleFor(field.visibility, { ageDays, sex: "MALE" })
      ? field.items.map((item) => item.labelPt)
      : [],
  );
}

function pediatricsV2(): FormDefinition {
  const definition = formDefinitionFor("PEDIATRIA", 2);
  if (definition === null) {
    throw new Error("Pediatria v2 is not published");
  }
  return definition;
}

describe("Pediatria v2: Caderneta da Criança milestones (T-PED-3)", () => {
  it("starts a new Pediatria prontuário on v2 and keeps v1 readable for signed records", () => {
    expect(createDefaultSpecialtyPayload("PEDIATRIA")).toEqual({
      specialty: "PEDIATRIA",
      schemaVersion: 2,
      values: {},
    });
    const v1 = formDefinitionFor("PEDIATRIA", 1);
    expect(v1).not.toBeNull();
    expect(
      allFields(v1?.sections.flatMap((section) => section.fields) ?? []).map((field) => field.id),
    ).toContain("milestones18to24m");
  });

  // Each row: age in months inside the band, a milestone of the band, the printed page.
  it.each([
    [0.5, "Postura: pernas e braços fletidos, cabeça lateralizada", 81],
    [1.5, "Sorri quando estimulada", 81],
    [1.5, "Abre as mãos", 81],
    [3, "Responde ativamente ao contato social", 81],
    [5, "Muda de posição (rola)", 81],
    [7, "Senta-se sem apoio", 82],
    [10, "Faz pinça", 82],
    [13, "Anda sem apoio", 82],
    [16, "Usa colher ou garfo", 82],
    [16, "Constrói torre de 2 cubos", 82],
    [16, "Fala 3 palavras", 82],
    [16, "Anda para trás", 82],
    [20, "Chuta bola", 83],
    [20, "Constrói torre de 3 cubos", 83],
    [27, "Pula com ambos os pés", 83],
    [33, "Brinca com outras crianças", 83],
    [39, "Equilibra-se em cada pé 1 segundo", 83],
    [45, "Emparelha cores", 84],
    [51, "Compreende 4 preposições", 84],
    [57, "Define 5 palavras", 84],
    [63, "Marcha ponta-calcanhar", 85],
    [69, "Copia um quadrado", 85],
  ])("shows at %s months the milestone %s (Caderneta, p. %s)", (months, label) => {
    expect(milestonesShownAt(pediatricsV2(), monthsToDays(months))).toContain(label);
  });

  // The band's own milestones stop at its end; they stay one more band as the "faixa anterior"
  // the Caderneta (p. 79) sends the doctor back to, and no longer.
  it.each([
    [15, "Usa colher ou garfo", 18],
    [18, "Chuta bola", 24],
    [30, "Brinca com outras crianças", 36],
    [1, "Sorri quando estimulada", 2],
  ])(
    "shows from %s months the milestone %s, ending its band at %s months",
    (fromMonths, label, toMonths) => {
      expect(milestonesShownAt(pediatricsV2(), monthsToDays(fromMonths) - 1)).not.toContain(label);
      expect(milestonesShownAt(pediatricsV2(), monthsToDays(fromMonths))).toContain(label);
      expect(milestonesShownAt(pediatricsV2(), monthsToDays(toMonths) - 1)).toContain(label);
    },
  );

  it("keeps a band on screen through the following band, as the previous band to check, and then hides it", () => {
    // "Usa colher" (15–18 m) is still asked at 23 months (18–24 m band) and gone at 24 months.
    expect(milestonesShownAt(pediatricsV2(), monthsToDays(24) - 1)).toContain(
      "Usa colher ou garfo",
    );
    expect(milestonesShownAt(pediatricsV2(), monthsToDays(24))).not.toContain(
      "Usa colher ou garfo",
    );
  });

  it("shows four milestones of the band at its start, and at most eight at any age", () => {
    expect(milestonesShownAt(pediatricsV2(), 0)).toHaveLength(4);
    for (let day = 0; day <= monthsToDays(72); day += 7) {
      expect(milestonesShownAt(pediatricsV2(), day).length).toBeLessThanOrEqual(8);
    }
  });

  it("drops the milestones that are not in the 6th edition", () => {
    const every = new Set(
      Array.from({ length: 73 }, (_, months) =>
        milestonesShownAt(pediatricsV2(), monthsToDays(months)),
      ).flat(),
    );
    expect(every).not.toContain("Constrói torre de 8 cubos");
    expect(every).not.toContain("Reconhece cores");
    expect(every).toContain("Copia círculos");
  });

  it("names the Caderneta edition and pages on the section", () => {
    const development = pediatricsV2().sections.find((section) => section.id === "development");
    expect(development?.titlePt).toBe(
      "Marcos do desenvolvimento (Caderneta da Criança, 6ª ed., p. 81–85)",
    );
  });
});
