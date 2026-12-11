import { categoryOf, proposeCategory } from "./classification";
import type { CategoryProposal, ClassificationDefinition } from "./classification";
import { categoryByRules } from "./category-rules";
import { codedFieldOption } from "./coded-field";
import { datePtBr } from "./date-field";
import { measurementQualifier } from "./exam-definition";
import type {
  UltrasoundCalculatorCitation,
  UltrasoundExamDefinition,
  UltrasoundFormula,
  UltrasoundMeasurement,
} from "./exam-definition";
import { evaluateFormula } from "./formula";
import type { FormulaResult } from "./formula";
import type { UltrasoundClassificationValue, UltrasoundReportValues } from "./report-payload";
import { ULTRASOUND_CALCULATORS, evaluateUltrasoundCalculator } from "./ultrasound-calculators";
import type { UltrasoundCalculatorOutcome } from "./ultrasound-calculators";
import { calculatorById } from "../calculators/calculator-registry";
import { ultrasoundExamDefinition } from "./exam-catalog";

/**
 * What the engine derives from a report and its definition (spec 04, D8): the computed formulas
 * and cited calculators shown while the doctor types, the proposed categories, the observations
 * the signature projects, and the report's lines for the PDF. Pure; used by the renderer, the
 * signature and the document alike, so they never disagree.
 */

/** The items of a group (1…n), or `[null]` for what does not repeat. */
export function itemsOf(values: UltrasoundReportValues, groupId: string | null): (number | null)[] {
  if (groupId === null) return [null];
  const count = values.groupItems[groupId] ?? 0;
  return Array.from({ length: count }, (_, index) => index + 1);
}

export function measurementValue(
  values: UltrasoundReportValues,
  measurementId: string,
  item: number | null,
): number | null {
  return (
    values.measurements.find(
      (entry) => entry.measurementId === measurementId && entry.item === item,
    )?.value ?? null
  );
}

export function classificationValue(
  values: UltrasoundReportValues,
  classificationId: string,
  item: number | null,
): UltrasoundClassificationValue | undefined {
  return values.classifications.find(
    (entry) => entry.classificationId === classificationId && entry.item === item,
  );
}

export interface ComputedFormula {
  readonly formula: UltrasoundFormula;
  readonly item: number | null;
  readonly result: FormulaResult;
}

export interface ComputedCalculator {
  readonly citation: UltrasoundCalculatorCitation;
  readonly labelPt: string;
  readonly item: number | null;
  readonly outcome: UltrasoundCalculatorOutcome;
}

function itemOfMeasurement(
  definition: UltrasoundExamDefinition,
  measurementId: string,
  item: number | null,
): number | null {
  const measurement = definition.measurements.find((candidate) => candidate.id === measurementId);
  return measurement?.groupId === null ? null : item;
}

/** Every formula, once per item of its group, in declaration order. */
export function computeFormulas(
  definition: UltrasoundExamDefinition,
  values: UltrasoundReportValues,
): ComputedFormula[] {
  const computed: ComputedFormula[] = [];
  const valueOf = (formulaId: string, item: number | null): number | null => {
    const found = computed.find(
      (entry) =>
        entry.formula.id === formulaId && (entry.item === item || entry.formula.groupId === null),
    );
    return found?.result.status === "OK" ? found.result.value : null;
  };
  for (const formula of definition.formulas) {
    for (const item of itemsOf(values, formula.groupId)) {
      const result = evaluateFormula(formula.expression, {
        measurement: (id) => measurementValue(values, id, itemOfMeasurement(definition, id, item)),
        formula: (id) => valueOf(id, item),
      });
      computed.push({ formula, item, result });
    }
  }
  return computed;
}

/** Every cited calculator, once per item of its group. */
export function computeCalculators(
  definition: UltrasoundExamDefinition,
  values: UltrasoundReportValues,
): ComputedCalculator[] {
  return definition.calculators.flatMap((citation) =>
    itemsOf(values, citation.groupId).map((item) => {
      const readsDates = ULTRASOUND_CALCULATORS[citation.calculatorId]?.inputKind === "DATE";
      const inputs = Object.fromEntries(
        Object.entries(citation.inputs).map(([input, boundId]) => [
          input,
          readsDates
            ? (values.dates?.[boundId] ?? null)
            : measurementValue(values, boundId, itemOfMeasurement(definition, boundId, item)),
        ]),
      );
      return {
        citation,
        labelPt: calculatorById(citation.calculatorId).labelPt,
        item,
        outcome: evaluateUltrasoundCalculator(citation.calculatorId, inputs),
      };
    }),
  );
}

/**
 * The category the engine proposes for one item of a classification: a `points` one from its
 * answers, a `categorical` one from its threshold rules over the item's values; `null` for a
 * `categorical` one without rules (the doctor chooses).
 */
export function classificationProposal(
  definition: UltrasoundExamDefinition,
  values: UltrasoundReportValues,
  classification: ClassificationDefinition,
  item: number | null,
): CategoryProposal | null {
  if (classification.kind === "points") {
    return proposeCategory(
      classification,
      classificationValue(values, classification.id, item)?.answers ?? {},
    );
  }
  if (classification.proposalRules === undefined) return null;
  const formulas = computeFormulas(definition, values);
  const code = categoryByRules(classification.proposalRules, {
    measurement: (id) => measurementValue(values, id, itemOfMeasurement(definition, id, item)),
    formula: (id) => {
      const found = formulas.find(
        (entry) =>
          entry.formula.id === id && (entry.formula.groupId === null || entry.item === item),
      );
      return found?.result.status === "OK" ? found.result.value : null;
    },
    coded: (id) => {
      const field = definition.codedFields?.find((candidate) => candidate.id === id);
      return codedValue(values, id, field?.groupId === null ? null : item);
    },
  });
  const category = code === null ? undefined : categoryOf(classification, code);
  return category === undefined
    ? { status: "NO_RULE_MET" }
    : { status: "OK", points: null, category };
}

export function codedValue(
  values: UltrasoundReportValues,
  fieldId: string,
  item: number | null,
): string | null {
  return (
    values.codedValues?.find((entry) => entry.fieldId === fieldId && entry.item === item)?.code ??
    null
  );
}

/**
 * One observation the signature writes per typed measurement (its unit comes from the catalog)
 * and per answered coded field (its answer code).
 */
export type UltrasoundObservation = { readonly code: string; readonly qualifier: string | null } & (
  { readonly value: number } | { readonly valueCode: string }
);

export function reportObservations(
  definition: UltrasoundExamDefinition,
  values: UltrasoundReportValues,
): UltrasoundObservation[] {
  const measured = values.measurements.flatMap((entry): UltrasoundObservation[] => {
    const measurement = definition.measurements.find(
      (candidate) => candidate.id === entry.measurementId,
    );
    if (measurement === undefined) return [];
    return [
      {
        code: measurement.observationCode,
        value: entry.value,
        qualifier: measurementQualifier(definition, measurement, entry.item),
      },
    ];
  });
  const coded = (values.codedValues ?? []).flatMap((entry): UltrasoundObservation[] => {
    const field = definition.codedFields?.find((candidate) => candidate.id === entry.fieldId);
    if (field === undefined) return [];
    return [
      {
        code: field.observationCode,
        valueCode: entry.code,
        qualifier: measurementQualifier(definition, field, entry.item),
      },
    ];
  });
  return [...measured, ...coded];
}

function numberPtBr(value: number, decimals: number): string {
  return new Intl.NumberFormat("pt-BR", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

export function formatMeasurement(measurement: UltrasoundMeasurement, value: number): string {
  return `${numberPtBr(value, measurement.decimals)} ${measurement.ucum}`;
}

/** The UCUM unity: the unit of a dimensionless formula (resistive index, ICA/CCA, Solbiati). */
export const DIMENSIONLESS_UCUM = "1";

export function formatFormulaResult(formula: UltrasoundFormula, result: FormulaResult): string {
  switch (result.status) {
    case "OK": {
      const number = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 4 }).format(
        result.value,
      );
      // UCUM "1" is the unity of a dimensionless value (an index, a ratio): it is printed bare.
      return formula.ucum === DIMENSIONLESS_UCUM ? number : `${number} ${formula.ucum}`;
    }
    case "MISSING_INPUT":
      return "aguardando medidas";
    case "DIVISION_BY_ZERO":
    case "NOT_FINITE":
      return "não calculável com as medidas informadas";
  }
}

export function formatCalculatorOutcome(outcome: UltrasoundCalculatorOutcome): string {
  switch (outcome.status) {
    case "OK":
      return outcome.textPt;
    case "MISSING_INPUT":
      return "aguardando medidas";
    case "OUT_OF_RANGE":
      return `medida fora da faixa da fórmula (${numberPtBr(outcome.min, 0)}–${numberPtBr(outcome.max, 0)} ${outcome.unit})`;
    case "INVALID_INPUT":
      return "medida inválida para a fórmula";
  }
}

function itemPrefix(
  definition: UltrasoundExamDefinition,
  groupId: string | null,
  item: number | null,
): string {
  const group = definition.groups.find((candidate) => candidate.id === groupId);
  return group === undefined || item === null ? "" : `${group.itemLabelPt} ${String(item)} — `;
}

/** The report as the PDF prints it: exam title, one line per finding and value, and the impression. */
export interface UltrasoundReportText {
  readonly examTitle: string;
  readonly findings: string[];
  readonly impression: string | null;
}

export function ultrasoundReportText(
  definition: UltrasoundExamDefinition,
  values: UltrasoundReportValues,
): UltrasoundReportText {
  const findings: string[] = [];
  for (const field of definition.dateFields ?? []) {
    const date = values.dates?.[field.id];
    if (date !== undefined) findings.push(`${field.labelPt}: ${datePtBr(date)}`);
  }
  for (const region of definition.regions) {
    const text = (values.findingsByRegion[region.id] ?? "").trim();
    if (text.length > 0) findings.push(`${region.labelPt}: ${text}`);
  }
  for (const measurement of definition.measurements) {
    for (const item of itemsOf(values, measurement.groupId)) {
      const value = measurementValue(values, measurement.id, item);
      if (value !== null) {
        findings.push(
          `${itemPrefix(definition, measurement.groupId, item)}${measurement.labelPt}: ${formatMeasurement(measurement, value)}`,
        );
      }
    }
  }
  for (const field of definition.codedFields ?? []) {
    for (const item of itemsOf(values, field.groupId)) {
      const code = codedValue(values, field.id, item);
      const option = code === null ? undefined : codedFieldOption(field, code);
      if (option !== undefined)
        findings.push(
          `${itemPrefix(definition, field.groupId, item)}${field.labelPt}: ${option.labelPt}`,
        );
    }
  }
  for (const computed of computeFormulas(definition, values)) {
    if (computed.result.status === "OK") {
      findings.push(
        `${itemPrefix(definition, computed.formula.groupId, computed.item)}${computed.formula.labelPt} (calculado): ${formatFormulaResult(computed.formula, computed.result)}`,
      );
    }
  }
  for (const computed of computeCalculators(definition, values)) {
    if (computed.outcome.status === "OK") {
      findings.push(
        `${itemPrefix(definition, computed.citation.groupId, computed.item)}${computed.labelPt}: ${computed.outcome.textPt}`,
      );
    }
  }
  for (const classification of definition.classifications) {
    for (const item of itemsOf(values, classification.groupId)) {
      const chosen = classificationValue(values, classification.id, item)?.category ?? null;
      const category = chosen === null ? undefined : categoryOf(classification, chosen);
      if (category !== undefined) {
        const description = category.descriptionPt.replace(/[.\s]+$/u, "");
        const recommendation =
          category.recommendationPt === null ? "" : ` Recomendação: ${category.recommendationPt}`;
        findings.push(
          `${itemPrefix(definition, classification.groupId, item)}${classification.labelPt}: ${category.labelPt} — ${description}.${recommendation}`,
        );
      }
    }
  }
  return { examTitle: definition.namePt, findings, impression: values.impression };
}

/**
 * The report as readable pt-BR lines (a form conversion keeps them in the SOAP text). A report
 * whose definition the catalogue lacks would not have passed its schema, so it has none.
 */
export function ultrasoundReportLinesPtBr(values: UltrasoundReportValues): string[] {
  const definition = ultrasoundExamDefinition(values.examTemplateKey, values.examTemplateVersion);
  if (definition === undefined) return [];
  const text = ultrasoundReportText(definition, values);
  const labelled = (label: string, value: string | null): string[] =>
    value === null || value.trim().length === 0 ? [] : [`${label}: ${value.trim()}`];
  return [
    `Tipo de exame: ${text.examTitle}`,
    ...labelled("Indicação clínica", values.clinicalIndication),
    ...labelled("Equipamento", values.equipment),
    ...text.findings.map((finding) => `Achados — ${finding}`),
    ...labelled("Impressão diagnóstica", text.impression),
  ];
}
