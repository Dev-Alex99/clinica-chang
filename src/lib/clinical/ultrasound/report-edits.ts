import { proposeCategory } from "./classification";
import type { ClassificationAnswers } from "./classification";
import type { UltrasoundExamDefinition } from "./exam-definition";
import { classificationProposal, classificationValue, itemsOf } from "./report-evaluation";
import { newUltrasoundReportValues } from "./report-payload";
import type { UltrasoundReportValues } from "./report-payload";

/**
 * The edits the report renderer makes to a v2 payload's `values`, as pure functions of the
 * definition (spec 04, D8). Each returns new values; none knows an exam type.
 */

/** A region's text after a phrase is clicked: it replaces an empty or stock text, else it is appended. */
export function withPhrase(
  definition: UltrasoundExamDefinition,
  values: UltrasoundReportValues,
  regionId: string,
  phrase: string,
): UltrasoundReportValues {
  const region = definition.regions.find((candidate) => candidate.id === regionId);
  const current = (values.findingsByRegion[regionId] ?? "").trim();
  const stock = region === undefined ? [] : [region.normalPhrasePt, ...region.alternativePhrasesPt];
  const next = current.length === 0 || stock.includes(current) ? phrase : `${current} ${phrase}`;
  return { ...values, findingsByRegion: { ...values.findingsByRegion, [regionId]: next } };
}

export function withRegionText(
  values: UltrasoundReportValues,
  regionId: string,
  text: string,
): UltrasoundReportValues {
  return { ...values, findingsByRegion: { ...values.findingsByRegion, [regionId]: text } };
}

/** Sets (or, with `null`, clears) one measured value. */
export function withMeasurement(
  values: UltrasoundReportValues,
  measurementId: string,
  item: number | null,
  value: number | null,
): UltrasoundReportValues {
  const others = values.measurements.filter(
    (entry) => !(entry.measurementId === measurementId && entry.item === item),
  );
  return {
    ...values,
    measurements: value === null ? others : [...others, { measurementId, item, value }],
  };
}

/** Sets (or, with `null`, clears) the answer of one coded field. */
export function withCodedValue(
  values: UltrasoundReportValues,
  fieldId: string,
  item: number | null,
  code: string | null,
): UltrasoundReportValues {
  const others = (values.codedValues ?? []).filter(
    (entry) => !(entry.fieldId === fieldId && entry.item === item),
  );
  return { ...values, codedValues: code === null ? others : [...others, { fieldId, item, code }] };
}

/** Sets (or, with `null`, clears) one date field. */
export function withDate(
  values: UltrasoundReportValues,
  fieldId: string,
  date: string | null,
): UltrasoundReportValues {
  const others = Object.fromEntries(
    Object.entries(values.dates ?? {}).filter(([id]) => id !== fieldId),
  );
  return { ...values, dates: date === null ? others : { ...others, [fieldId]: date } };
}

export function withAddedItem(
  values: UltrasoundReportValues,
  groupId: string,
): UltrasoundReportValues {
  return {
    ...values,
    groupItems: { ...values.groupItems, [groupId]: (values.groupItems[groupId] ?? 0) + 1 },
  };
}

/** Removes one item of a group with its values; the items after it move up one number. */
export function withoutItem(
  definition: UltrasoundExamDefinition,
  values: UltrasoundReportValues,
  groupId: string,
  item: number,
): UltrasoundReportValues {
  const inGroup = (id: string, list: readonly { id: string; groupId: string | null }[]) =>
    list.find((candidate) => candidate.id === id)?.groupId === groupId;
  const renumber = <Entry extends { item: number | null }>(entry: Entry): Entry =>
    entry.item !== null && entry.item > item ? { ...entry, item: entry.item - 1 } : entry;
  const codedFields = definition.codedFields ?? [];
  return {
    ...values,
    ...(values.codedValues === undefined
      ? {}
      : {
          codedValues: values.codedValues
            .filter((entry) => !(inGroup(entry.fieldId, codedFields) && entry.item === item))
            .map((entry) => (inGroup(entry.fieldId, codedFields) ? renumber(entry) : entry)),
        }),
    groupItems: {
      ...values.groupItems,
      [groupId]: Math.max(0, (values.groupItems[groupId] ?? 0) - 1),
    },
    measurements: values.measurements
      .filter(
        (entry) => !(inGroup(entry.measurementId, definition.measurements) && entry.item === item),
      )
      .map((entry) =>
        inGroup(entry.measurementId, definition.measurements) ? renumber(entry) : entry,
      ),
    classifications: values.classifications
      .filter(
        (entry) =>
          !(inGroup(entry.classificationId, definition.classifications) && entry.item === item),
      )
      .map((entry) =>
        inGroup(entry.classificationId, definition.classifications) ? renumber(entry) : entry,
      ),
  };
}

function proposedCode(
  definition: UltrasoundExamDefinition,
  classificationId: string,
  answers: ClassificationAnswers,
): string | null {
  const classification = definition.classifications.find(
    (candidate) => candidate.id === classificationId,
  );
  if (classification?.kind !== "points") return null;
  const proposal = proposeCategory(classification, answers);
  return proposal.status === "OK" ? proposal.category.code : null;
}

/**
 * New answers of a `points` classification. The kept category follows the proposal while the
 * doctor has not chosen another one; a category the doctor overrode stays.
 */
export function withAnswers(
  definition: UltrasoundExamDefinition,
  values: UltrasoundReportValues,
  classificationId: string,
  item: number | null,
  answers: ClassificationAnswers,
): UltrasoundReportValues {
  const existing = values.classifications.find(
    (entry) => entry.classificationId === classificationId && entry.item === item,
  );
  const previousProposal = proposedCode(definition, classificationId, existing?.answers ?? {});
  const followsProposal =
    existing === undefined || existing.category === null || existing.category === previousProposal;
  const category = followsProposal
    ? proposedCode(definition, classificationId, answers)
    : existing.category;
  const entry = {
    classificationId,
    item,
    answers: Object.fromEntries(Object.entries(answers).map(([id, codes]) => [id, [...codes]])),
    category,
  };
  return {
    ...values,
    classifications: [...withoutClassification(values, classificationId, item), entry],
  };
}

function withoutClassification(
  values: UltrasoundReportValues,
  classificationId: string,
  item: number | null,
) {
  return values.classifications.filter(
    (entry) => !(entry.classificationId === classificationId && entry.item === item),
  );
}

function ruleProposalCode(
  definition: UltrasoundExamDefinition,
  values: UltrasoundReportValues,
  classification: UltrasoundExamDefinition["classifications"][number],
  item: number | null,
): string | null {
  const proposal = classificationProposal(definition, values, classification, item);
  return proposal?.status === "OK" ? proposal.category.code : null;
}

/**
 * `after` (an edit of `before`'s values) with each threshold-rule classification still following
 * its proposal: the kept category moves with the values while it is empty or the previous proposal;
 * a category the doctor chose stays.
 */
export function withFollowedProposals(
  definition: UltrasoundExamDefinition,
  before: UltrasoundReportValues,
  after: UltrasoundReportValues,
): UltrasoundReportValues {
  let next = after;
  for (const classification of definition.classifications) {
    if (classification.kind !== "categorical" || classification.proposalRules === undefined)
      continue;
    for (const item of itemsOf(after, classification.groupId)) {
      const kept = classificationValue(after, classification.id, item)?.category ?? null;
      const proposed = ruleProposalCode(definition, after, classification, item);
      if (
        kept === proposed ||
        (kept !== null && kept !== ruleProposalCode(definition, before, classification, item))
      )
        continue;
      next = withCategory(next, classification.id, item, proposed);
    }
  }
  return next;
}

/** The category the doctor keeps (`null` clears it). */
export function withCategory(
  values: UltrasoundReportValues,
  classificationId: string,
  item: number | null,
  category: string | null,
): UltrasoundReportValues {
  const existing = values.classifications.find(
    (entry) => entry.classificationId === classificationId && entry.item === item,
  );
  const entry = { classificationId, item, answers: existing?.answers ?? {}, category };
  return {
    ...values,
    classifications: [...withoutClassification(values, classificationId, item), entry],
  };
}

/** Whether the report holds anything the doctor wrote beyond a fresh report of its definition. */
export function hasWrittenContent(
  definition: UltrasoundExamDefinition,
  values: UltrasoundReportValues,
): boolean {
  const fresh = newUltrasoundReportValues(definition);
  const regionEdited = Object.entries(values.findingsByRegion).some(
    ([regionId, text]) => text.trim() !== (fresh.findingsByRegion[regionId] ?? "").trim(),
  );
  return (
    regionEdited ||
    values.measurements.length > 0 ||
    (values.codedValues ?? []).length > 0 ||
    Object.keys(values.dates ?? {}).length > 0 ||
    values.classifications.length > 0 ||
    (values.impression ?? "").trim() !== (fresh.impression ?? "").trim()
  );
}

/** A fresh report of another exam type, keeping the indication and the equipment. */
export function withExamType(
  values: UltrasoundReportValues,
  definition: UltrasoundExamDefinition,
): UltrasoundReportValues {
  return {
    ...newUltrasoundReportValues(definition),
    clinicalIndication: values.clinicalIndication,
    equipment: values.equipment,
  };
}

/** The content of a personal `ULTRASOUND_REPORT` template (spec 03) the report applies. */
export interface PersonalUltrasoundTemplate {
  readonly findings?: readonly string[] | undefined;
  readonly impression?: string | undefined;
}

/**
 * Applies a personal template over the definition: each finding line "Região: texto" whose region
 * label is one of the exam's replaces that region's text; its impression replaces the impression.
 * Lines naming no region (measurements, computed values) are not applied: values are per patient.
 */
export function withPersonalTemplate(
  definition: UltrasoundExamDefinition,
  values: UltrasoundReportValues,
  template: PersonalUltrasoundTemplate,
): UltrasoundReportValues {
  const findingsByRegion = { ...values.findingsByRegion };
  for (const line of template.findings ?? []) {
    const region = definition.regions.find((candidate) => line.startsWith(`${candidate.labelPt}:`));
    if (region !== undefined) {
      findingsByRegion[region.id] = line.slice(region.labelPt.length + 1).trim();
    }
  }
  const impression = (template.impression ?? "").trim();
  return {
    ...values,
    findingsByRegion,
    impression: impression.length > 0 ? impression : values.impression,
  };
}

/** The template content the report saves: its exam type, region lines and impression. */
export function personalTemplateContent(
  definition: UltrasoundExamDefinition,
  values: UltrasoundReportValues,
) {
  const findings = definition.regions.flatMap((region) => {
    const text = (values.findingsByRegion[region.id] ?? "").trim();
    return text.length === 0 ? [] : [`${region.labelPt}: ${text}`];
  });
  return {
    examTemplateKey: definition.key,
    examTitle: definition.namePt,
    findings,
    ...(values.impression === null ? {} : { impression: values.impression }),
  };
}
