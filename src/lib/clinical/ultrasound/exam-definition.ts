import { z } from "zod";
import { CALCULATOR_IDS } from "../calculators/calculator-registry";
import type { CalculatorId } from "../calculators/calculator-registry";
import { classificationDefinitionSchema } from "./classification";
import { codedFieldOption, codedFieldSchema } from "./coded-field";
import { dateFieldSchema } from "./date-field";
import { formulaExpressionSchema, formulaReferences } from "./formula";
import { ULTRASOUND_CALCULATORS } from "./ultrasound-calculators";

/**
 * `UltrasoundExamDefinition` (spec 04, D8; ADR 0005): an ultrasound exam type is only data. A
 * generic engine renders it, compiles its payload schema, projects its measurements to
 * `observations` when the record is signed and prints it in the report PDF. Adding an exam type
 * is adding a definition (and the observation codes it declares): no component, no `switch`
 * branch, no migration.
 *
 * Like the clinical forms (D5), a published definition never changes: a change is a new
 * `version`, and a signed record is read with the version it was written with.
 */

const idSchema = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, "Identificador inválido.");
const textPt = (max: number) => z.string().trim().min(1).max(max);

/** `observation_codes.code`: upper snake case, at most 40 characters, category `ULTRASOUND`. */
export const ULTRASOUND_OBSERVATION_CODE_PATTERN = /^USG_[A-Z0-9_]{1,36}$/;

/** `observations.value` is `numeric(7,2)`: at most two decimals and five integer digits. */
const MAX_STORED_DECIMALS = 2;
const MAX_STORED_VALUE = 99_999.99;

/** The longest `observations.qualifier` (varchar(120)). */
export const MAX_QUALIFIER_LENGTH = 120;

const regionSchema = z
  .object({
    id: idSchema,
    labelPt: textPt(120),
    /** The sentence a normal exam writes for the region; the report starts with it. */
    normalPhrasePt: textPt(2000),
    /** Frequent alternative findings, inserted with one click; the text stays free. */
    alternativePhrasesPt: z.array(textPt(2000)).max(30),
  })
  .strict();

const groupSchema = z
  .object({
    id: idSchema,
    /** Singular label of one item, numbered in the report and the qualifier: "Nódulo" → "Nódulo 2". */
    itemLabelPt: textPt(60),
    maxItems: z.number().int().min(1).max(20),
  })
  .strict();

const measurementSchema = z
  .object({
    id: idSchema,
    /** Self-standing pt-BR label, with its qualifier: "Rim direito — comprimento". */
    labelPt: textPt(120),
    /** `display_pt` of the observation code, without the qualifier: "Rim — comprimento". */
    codeDisplayPt: textPt(120),
    observationCode: z
      .string()
      .regex(ULTRASOUND_OBSERVATION_CODE_PATTERN, "Código de observação inválido."),
    ucum: textPt(20),
    decimals: z.number().int().min(0).max(MAX_STORED_DECIMALS),
    minPlausible: z.number().min(0).max(MAX_STORED_VALUE),
    maxPlausible: z.number().min(0).max(MAX_STORED_VALUE),
    /** What the code alone does not say (a side, a lobe), stored as the observation's qualifier. */
    qualifierPt: textPt(50).nullable(),
    /** The region it is typed under; `null` for the exam's general measurements. */
    regionId: idSchema.nullable(),
    /** The repeatable group (nodule, fetus) it belongs to: one value per item. */
    groupId: idSchema.nullable(),
  })
  .strict()
  .refine((measurement) => measurement.minPlausible < measurement.maxPlausible, {
    message: "Faixa plausível inválida.",
  });

const formulaSchema = z
  .object({
    id: idSchema,
    labelPt: textPt(120),
    ucum: textPt(20),
    expression: formulaExpressionSchema,
    /** Evaluated once per item of this group, reading that item's measurements. */
    groupId: idSchema.nullable(),
  })
  .strict();

const KNOWN_CALCULATOR_IDS: ReadonlySet<string> = new Set(CALCULATOR_IDS);

function isCalculatorId(value: string): value is CalculatorId {
  return KNOWN_CALCULATOR_IDS.has(value);
}

const calculatorCitationSchema = z
  .object({
    calculatorId: z.custom<CalculatorId>(
      (value) => typeof value === "string" && isCalculatorId(value),
      "Calculadora desconhecida.",
    ),
    /** Each input of the calculator, bound to a measurement id of the definition. */
    inputs: z.record(z.string(), idSchema),
    groupId: idSchema.nullable(),
  })
  .strict();

const definitionObjectSchema = z
  .object({
    key: z.string().regex(/^[a-z][a-z0-9_]{1,59}$/, "Chave do tipo de exame inválida."),
    version: z.number().int().min(1),
    namePt: textPt(200),
    /** `FEMALE` or `MALE` when the exam only applies to that biological sex (obstetric: FEMALE). */
    applicableSex: z.enum(["FEMALE", "MALE"]).nullable(),
    /** Every shipped definition awaits the clinic's medical lead (Dra. Adalfa). */
    clinicalValidation: z.literal("PENDING"),
    /** The impression of a normal exam, written when the report starts. */
    normalImpressionPt: textPt(5000),
    regions: z.array(regionSchema).min(1).max(40),
    groups: z.array(groupSchema).max(10),
    measurements: z.array(measurementSchema).max(80),
    /** Closed answers per segment and side (patency, reflux, waveform); absent means none. */
    codedFields: z.array(codedFieldSchema).max(80).optional(),
    /** Dates typed in the report (DUM, exam date) that date calculators read; absent means none. */
    dateFields: z.array(dateFieldSchema).max(5).optional(),
    formulas: z.array(formulaSchema).max(40),
    calculators: z.array(calculatorCitationSchema).max(20),
    classifications: z.array(classificationDefinitionSchema).max(10),
  })
  .strict();

export type UltrasoundExamDefinition = z.infer<typeof definitionObjectSchema>;

export const ultrasoundExamDefinitionSchema = definitionObjectSchema.superRefine(
  (definition, ctx) => {
    for (const issue of crossReferenceIssues(definition)) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: issue });
    }
  },
);

/** A definition as a module writes it, before the schema checks it. */
export type UltrasoundExamDefinitionInput = z.input<typeof ultrasoundExamDefinitionSchema>;
export type UltrasoundRegion = UltrasoundExamDefinition["regions"][number];
export type UltrasoundGroup = UltrasoundExamDefinition["groups"][number];
export type UltrasoundMeasurement = UltrasoundExamDefinition["measurements"][number];
export type UltrasoundFormula = UltrasoundExamDefinition["formulas"][number];
export type UltrasoundCalculatorCitation = UltrasoundExamDefinition["calculators"][number];

function duplicates(ids: readonly string[]): string[] {
  return ids.filter((id, index) => ids.indexOf(id) !== index);
}

/** References a definition must keep consistent; each problem is an English message for the catalog test. */
function crossReferenceIssues(definition: UltrasoundExamDefinition): string[] {
  const issues: string[] = [];
  const codedFields = definition.codedFields ?? [];
  const regionIds = new Set(definition.regions.map((region) => region.id));
  const groupIds = new Set(definition.groups.map((group) => group.id));
  const measurementsById = new Map(
    definition.measurements.map((measurement) => [measurement.id, measurement]),
  );
  const groupItemLabel = (groupId: string | null): string | undefined =>
    definition.groups.find((group) => group.id === groupId)?.itemLabelPt;
  const groupOf = (groupId: string | null, owner: string): void => {
    if (groupId !== null && !groupIds.has(groupId))
      issues.push(`${owner} names unknown group ${groupId}`);
  };

  for (const [list, ids] of [
    ["region", definition.regions.map((region) => region.id)],
    ["group", definition.groups.map((group) => group.id)],
    ["measurement", definition.measurements.map((measurement) => measurement.id)],
    ["formula", definition.formulas.map((formula) => formula.id)],
    ["classification", definition.classifications.map((classification) => classification.id)],
    ["coded field", codedFields.map((field) => field.id)],
    ["date field", (definition.dateFields ?? []).map((field) => field.id)],
    [
      "observation code and qualifier",
      // The stored qualifier starts with the group's item label ("Nódulo do lobo direito 2"), so
      // the group keeps one code apart without repeating the location in `qualifierPt`.
      [...definition.measurements, ...codedFields].map(
        (owner) =>
          `${owner.observationCode} ${groupItemLabel(owner.groupId) ?? ""} ${owner.qualifierPt ?? ""}`,
      ),
    ],
  ] as const) {
    for (const id of duplicates(ids)) issues.push(`Duplicate ${list} ${id}`);
  }

  for (const measurement of definition.measurements) {
    if (measurement.regionId !== null && !regionIds.has(measurement.regionId)) {
      issues.push(`Measurement ${measurement.id} names unknown region ${measurement.regionId}`);
    }
    groupOf(measurement.groupId, `Measurement ${measurement.id}`);
  }

  for (const field of codedFields) {
    if (field.regionId !== null && !regionIds.has(field.regionId)) {
      issues.push(`Coded field ${field.id} names unknown region ${field.regionId}`);
    }
    groupOf(field.groupId, `Coded field ${field.id}`);
    for (const code of duplicates(field.options.map((option) => option.code))) {
      issues.push(`Coded field ${field.id} repeats option ${code}`);
    }
  }

  const earlierFormulas = new Map<string, string | null>();
  for (const formula of definition.formulas) {
    groupOf(formula.groupId, `Formula ${formula.id}`);
    const references = formulaReferences(formula.expression);
    for (const id of references.measurements) {
      const measurement = measurementsById.get(id);
      if (measurement === undefined) {
        issues.push(`Formula ${formula.id} reads unknown measurement ${id}`);
      } else if (measurement.groupId !== null && measurement.groupId !== formula.groupId) {
        issues.push(`Formula ${formula.id} reads measurement ${id} of another group`);
      }
    }
    for (const id of references.formulas) {
      if (!earlierFormulas.has(id)) {
        issues.push(`Formula ${formula.id} reads formula ${id}, which is not declared before it`);
      } else if (
        (earlierFormulas.get(id) ?? null) !== null &&
        earlierFormulas.get(id) !== formula.groupId
      ) {
        issues.push(`Formula ${formula.id} reads formula ${id} of another group`);
      }
    }
    earlierFormulas.set(formula.id, formula.groupId);
  }

  for (const citation of definition.calculators) {
    groupOf(citation.groupId, `Calculator ${citation.calculatorId}`);
    const calculator = ULTRASOUND_CALCULATORS[citation.calculatorId];
    if (calculator === undefined) {
      issues.push(`Calculator ${citation.calculatorId} does not take ultrasound measurements`);
      continue;
    }
    const bound = Object.keys(citation.inputs).sort();
    if (bound.join() !== [...calculator.inputs].sort().join()) {
      issues.push(
        `Calculator ${citation.calculatorId} binds ${bound.join()} instead of ${calculator.inputs.join()}`,
      );
    }
    if (calculator.inputKind === "DATE") {
      for (const fieldId of Object.values(citation.inputs)) {
        if (!(definition.dateFields ?? []).some((field) => field.id === fieldId)) {
          issues.push(`Calculator ${citation.calculatorId} reads unknown date field ${fieldId}`);
        }
      }
      continue;
    }
    for (const measurementId of Object.values(citation.inputs)) {
      const measurement = measurementsById.get(measurementId);
      if (measurement === undefined) {
        issues.push(
          `Calculator ${citation.calculatorId} reads unknown measurement ${measurementId}`,
        );
      } else if (measurement.ucum !== "mm") {
        issues.push(
          `Calculator ${citation.calculatorId} reads ${measurementId}, which is not in mm`,
        );
      } else if (measurement.groupId !== null && measurement.groupId !== citation.groupId) {
        issues.push(
          `Calculator ${citation.calculatorId} reads measurement ${measurementId} of another group`,
        );
      }
    }
  }

  for (const classification of definition.classifications) {
    groupOf(classification.groupId, `Classification ${classification.id}`);
    const codes = classification.categories.map((category) => category.code);
    if (classification.kind === "categorical")
      issues.push(...proposalRuleIssues(definition, classification));
    for (const code of duplicates(codes))
      issues.push(`Classification ${classification.id} repeats category ${code}`);
    if (classification.kind === "points") {
      for (const id of duplicates(classification.descriptors.map((descriptor) => descriptor.id))) {
        issues.push(`Classification ${classification.id} repeats descriptor ${id}`);
      }
      for (const descriptor of classification.descriptors) {
        for (const code of duplicates(descriptor.options.map((option) => option.code))) {
          issues.push(`Descriptor ${descriptor.id} repeats option ${code}`);
        }
      }
      const minimums = classification.thresholds.map((threshold) => threshold.minPoints);
      if (
        minimums[0] !== 0 ||
        minimums.some((value, index) => index > 0 && value <= (minimums[index - 1] ?? 0))
      ) {
        issues.push(`Classification ${classification.id} thresholds must start at 0 and ascend`);
      }
      for (const threshold of classification.thresholds) {
        if (!codes.includes(threshold.category)) {
          issues.push(
            `Classification ${classification.id} threshold names unknown category ${threshold.category}`,
          );
        }
      }
    }
  }
  return issues;
}

/**
 * What the threshold rules of a categorical classification may read: its own categories, and
 * measurements, formulas and coded fields of the definition that are exam-wide or in its group.
 */
function proposalRuleIssues(
  definition: UltrasoundExamDefinition,
  classification: Extract<
    UltrasoundExamDefinition["classifications"][number],
    { kind: "categorical" }
  >,
): string[] {
  const issues: string[] = [];
  const owner = `Classification ${classification.id} rule`;
  for (const rule of classification.proposalRules ?? []) {
    if (!classification.categories.some((category) => category.code === rule.category)) {
      issues.push(`${owner} names unknown category ${rule.category}`);
    }
    for (const condition of rule.when) {
      const kind = condition.source === "coded" ? "coded field" : condition.source;
      const target =
        condition.source === "measurement"
          ? definition.measurements.find((candidate) => candidate.id === condition.id)
          : condition.source === "formula"
            ? definition.formulas.find((candidate) => candidate.id === condition.id)
            : definition.codedFields?.find((candidate) => candidate.id === condition.id);
      if (target === undefined) {
        issues.push(`${owner} reads unknown ${kind} ${condition.id}`);
        continue;
      }
      if (target.groupId !== null && target.groupId !== classification.groupId) {
        issues.push(`${owner} reads ${kind} ${condition.id} of another group`);
      }
      if (condition.source === "coded" && "options" in target) {
        for (const code of condition.codes.filter(
          (candidate) => codedFieldOption(target, candidate) === undefined,
        )) {
          issues.push(`${owner} names unknown answer ${code} of ${condition.id}`);
        }
      }
    }
  }
  return issues;
}

/** The observation qualifier of one measured or coded value: its own qualifier and its group item, if any. */
export function measurementQualifier(
  definition: UltrasoundExamDefinition,
  measurement: Pick<UltrasoundMeasurement, "groupId" | "qualifierPt">,
  item: number | null,
): string | null {
  const group = definition.groups.find((candidate) => candidate.id === measurement.groupId);
  const parts = [
    ...(group !== undefined && item !== null ? [`${group.itemLabelPt} ${String(item)}`] : []),
    ...(measurement.qualifierPt === null ? [] : [measurement.qualifierPt]),
  ];
  return parts.length === 0 ? null : parts.join(" — ");
}
