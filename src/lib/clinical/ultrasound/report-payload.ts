import { z } from "zod";
import { categoryOf } from "./classification";
import { codedFieldOption } from "./coded-field";
import { isIsoDate } from "./date-field";
import { ultrasoundExamDefinition } from "./exam-catalog";
import type { UltrasoundExamDefinition } from "./exam-definition";
import { roundHalfAwayFromZero } from "./formula";

/**
 * The `ultrasound` payload, version 2 (spec 04, D8): the report of one exam definition, under the
 * `{ specialty, schemaVersion, values }` envelope. Its schema is compiled from the definition the
 * report names (`examTemplateKey`, `examTemplateVersion`): regions, measurements with their
 * plausible range and decimals, repeatable items and classifications. Version 1 (free regions,
 * before spec 04) stays readable as it was signed.
 */

const NUMBER_PT_BR = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });

function normalizeOptionalText(value: unknown): unknown {
  if (typeof value !== "string") return value;
  const trimmed = value.trim();
  return trimmed.length === 0 ? null : trimmed;
}

const optionalText = (max: number) =>
  z.preprocess(
    normalizeOptionalText,
    z
      .string()
      .max(max, `Deve ter no máximo ${String(max)} caracteres.`)
      .nullable(),
  );

const idSchema = z.string().min(1).max(40);
const itemSchema = z.number().int().min(1).nullable();

export const ultrasoundReportValuesBaseSchema = z
  .object({
    examTemplateKey: z.string().min(1, "Tipo de exame é obrigatório.").max(60),
    examTemplateVersion: z.number().int().min(1),
    clinicalIndication: optionalText(2000),
    equipment: optionalText(200),
    /** Free, editable text by region id; it starts with the region's normal phrase. */
    findingsByRegion: z.record(
      idSchema,
      z.string().max(5000, "O achado deve ter no máximo 5.000 caracteres."),
    ),
    /** How many items (nodules, fetuses) each repeatable group has. */
    groupItems: z.record(idSchema, z.number().int().min(0)),
    measurements: z
      .array(
        z
          .object({ measurementId: idSchema, item: itemSchema, value: z.number().finite() })
          .strict(),
      )
      .max(400),
    classifications: z
      .array(
        z
          .object({
            classificationId: idSchema,
            item: itemSchema,
            /** Chosen option codes by descriptor id (`points` classifications). */
            answers: z.record(idSchema, z.array(z.string().min(1).max(20)).max(20)),
            /** The category the doctor kept (the proposal, or another one); `null` for none yet. */
            category: z.string().min(1).max(20).nullable(),
          })
          .strict(),
      )
      .max(100),
    impression: optionalText(5000),
    /**
     * The answers of the definition's coded fields (ticket 14b). Optional, and never added when
     * absent, so a report written before them keeps its exact payload and content hash.
     */
    codedValues: z
      .array(
        z.object({ fieldId: idSchema, item: itemSchema, code: z.string().min(1).max(40) }).strict(),
      )
      .max(400)
      .optional(),
    /** The definition's date fields (DUM, exam date) as `YYYY-MM-DD`; optional like `codedValues`. */
    dates: z.record(idSchema, z.string().max(10)).optional(),
  })
  .strict("Campo não permitido no laudo de ultrassonografia.");

export type UltrasoundReportValues = z.infer<typeof ultrasoundReportValuesBaseSchema>;
export type UltrasoundMeasurementValue = UltrasoundReportValues["measurements"][number];
export type UltrasoundClassificationValue = UltrasoundReportValues["classifications"][number];
export type UltrasoundCodedValue = NonNullable<UltrasoundReportValues["codedValues"]>[number];

interface ReportIssue {
  readonly path: (string | number)[];
  readonly message: string;
}

/** Whether `item` fits an entry of `groupId`: no item outside a group, an existing item inside. */
function itemIssue(
  groupId: string | null,
  item: number | null,
  groupItems: Readonly<Record<string, number>>,
): string | null {
  if (groupId === null) {
    return item === null ? null : "Este campo não se repete.";
  }
  if (item === null) return "Informe o item (nódulo, feto) do valor.";
  return item <= (groupItems[groupId] ?? 0) ? null : "Item inexistente.";
}

/** Every way `values` breaks `definition`, with pt-BR messages and paths inside `values`. */
export function reportIssues(
  definition: UltrasoundExamDefinition,
  values: UltrasoundReportValues,
): ReportIssue[] {
  const issues: ReportIssue[] = [];
  const regionIds = new Set(definition.regions.map((region) => region.id));
  for (const regionId of Object.keys(values.findingsByRegion)) {
    if (!regionIds.has(regionId))
      issues.push({
        path: ["findingsByRegion", regionId],
        message: "Região inexistente neste exame.",
      });
  }

  for (const [groupId, count] of Object.entries(values.groupItems)) {
    const group = definition.groups.find((candidate) => candidate.id === groupId);
    if (group === undefined) {
      issues.push({ path: ["groupItems", groupId], message: "Grupo inexistente neste exame." });
    } else if (count > group.maxItems) {
      issues.push({
        path: ["groupItems", groupId],
        message: `No máximo ${String(group.maxItems)} itens.`,
      });
    }
  }

  const seenMeasurements = new Set<string>();
  values.measurements.forEach((entry, index) => {
    const measurement = definition.measurements.find(
      (candidate) => candidate.id === entry.measurementId,
    );
    if (measurement === undefined) {
      issues.push({
        path: ["measurements", index, "measurementId"],
        message: "Medida inexistente neste exame.",
      });
      return;
    }
    const key = `${entry.measurementId}#${String(entry.item)}`;
    if (seenMeasurements.has(key))
      issues.push({ path: ["measurements", index], message: "Medida repetida." });
    seenMeasurements.add(key);
    const wrongItem = itemIssue(measurement.groupId, entry.item, values.groupItems);
    if (wrongItem !== null)
      issues.push({ path: ["measurements", index, "item"], message: wrongItem });
    if (entry.value < measurement.minPlausible || entry.value > measurement.maxPlausible) {
      issues.push({
        path: ["measurements", index, "value"],
        message: `${measurement.labelPt}: informe um valor entre ${NUMBER_PT_BR.format(measurement.minPlausible)} e ${NUMBER_PT_BR.format(measurement.maxPlausible)} ${measurement.ucum}.`,
      });
    } else if (roundHalfAwayFromZero(entry.value, measurement.decimals) !== entry.value) {
      issues.push({
        path: ["measurements", index, "value"],
        message: `${measurement.labelPt}: use no máximo ${String(measurement.decimals)} casa(s) decimal(is).`,
      });
    }
  });

  issues.push(...codedValueIssues(definition, values));
  for (const [fieldId, date] of Object.entries(values.dates ?? {})) {
    const field = (definition.dateFields ?? []).find((candidate) => candidate.id === fieldId);
    if (field === undefined) {
      issues.push({ path: ["dates", fieldId], message: "Data inexistente neste exame." });
    } else if (!isIsoDate(date)) {
      issues.push({ path: ["dates", fieldId], message: `${field.labelPt}: data inválida.` });
    }
  }

  const seenClassifications = new Set<string>();
  values.classifications.forEach((entry, index) => {
    const classification = definition.classifications.find(
      (candidate) => candidate.id === entry.classificationId,
    );
    if (classification === undefined) {
      issues.push({
        path: ["classifications", index, "classificationId"],
        message: "Classificação inexistente neste exame.",
      });
      return;
    }
    const key = `${entry.classificationId}#${String(entry.item)}`;
    if (seenClassifications.has(key))
      issues.push({ path: ["classifications", index], message: "Classificação repetida." });
    seenClassifications.add(key);
    const wrongItem = itemIssue(classification.groupId, entry.item, values.groupItems);
    if (wrongItem !== null)
      issues.push({ path: ["classifications", index, "item"], message: wrongItem });
    if (entry.category !== null && categoryOf(classification, entry.category) === undefined) {
      issues.push({
        path: ["classifications", index, "category"],
        message: "Categoria inexistente nesta classificação.",
      });
    }
    for (const [descriptorId, codes] of Object.entries(entry.answers)) {
      const descriptor =
        classification.kind === "points"
          ? classification.descriptors.find((candidate) => candidate.id === descriptorId)
          : undefined;
      const valid =
        descriptor !== undefined &&
        (descriptor.multiple || codes.length <= 1) &&
        new Set(codes).size === codes.length &&
        codes.every((code) => descriptor.options.some((option) => option.code === code));
      if (!valid)
        issues.push({
          path: ["classifications", index, "answers", descriptorId],
          message: "Resposta inválida.",
        });
    }
  });
  return issues;
}

function codedValueIssues(
  definition: UltrasoundExamDefinition,
  values: UltrasoundReportValues,
): ReportIssue[] {
  const issues: ReportIssue[] = [];
  const seen = new Set<string>();
  (values.codedValues ?? []).forEach((entry, index) => {
    const field = (definition.codedFields ?? []).find(
      (candidate) => candidate.id === entry.fieldId,
    );
    if (field === undefined) {
      issues.push({
        path: ["codedValues", index, "fieldId"],
        message: "Campo inexistente neste exame.",
      });
      return;
    }
    const key = `${entry.fieldId}#${String(entry.item)}`;
    if (seen.has(key)) issues.push({ path: ["codedValues", index], message: "Campo repetido." });
    seen.add(key);
    const wrongItem = itemIssue(field.groupId, entry.item, values.groupItems);
    if (wrongItem !== null)
      issues.push({ path: ["codedValues", index, "item"], message: wrongItem });
    if (codedFieldOption(field, entry.code) === undefined) {
      issues.push({
        path: ["codedValues", index, "code"],
        message: `${field.labelPt}: resposta inexistente.`,
      });
    }
  });
  return issues;
}

function addIssues(ctx: z.RefinementCtx, issues: readonly ReportIssue[]): void {
  for (const issue of issues) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: issue.path, message: issue.message });
  }
}

/** The values schema of one definition: the payload compiler of D8. */
export function ultrasoundReportValuesSchema(definition: UltrasoundExamDefinition) {
  return ultrasoundReportValuesBaseSchema.superRefine((values, ctx) => {
    if (
      values.examTemplateKey !== definition.key ||
      values.examTemplateVersion !== definition.version
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["examTemplateKey"],
        message: "Tipo de exame divergente.",
      });
      return;
    }
    addIssues(ctx, reportIssues(definition, values));
  });
}

/** The values of any report: validated against the definition it names, found in the catalogue. */
export const ultrasoundReportAnyValuesSchema = ultrasoundReportValuesBaseSchema.superRefine(
  (values, ctx) => {
    const definition = ultrasoundExamDefinition(values.examTemplateKey, values.examTemplateVersion);
    if (definition === undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["examTemplateKey"],
        message: "Tipo de exame desconhecido.",
      });
      return;
    }
    addIssues(ctx, reportIssues(definition, values));
  },
);

/** A new report of `definition`: each region with its normal phrase, the normal impression, no values. */
export function newUltrasoundReportValues(
  definition: UltrasoundExamDefinition,
): UltrasoundReportValues {
  return {
    examTemplateKey: definition.key,
    examTemplateVersion: definition.version,
    clinicalIndication: null,
    equipment: null,
    findingsByRegion: Object.fromEntries(
      definition.regions.map((region) => [region.id, region.normalPhrasePt]),
    ),
    groupItems: Object.fromEntries(definition.groups.map((group) => [group.id, 1])),
    measurements: [],
    classifications: [],
    impression: definition.normalImpressionPt,
  };
}
