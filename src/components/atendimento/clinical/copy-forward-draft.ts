import { specialtyPayloadSchema } from "@/lib/clinical/clinical-schemas";
import { isCopyForwardValueEmpty, specialtySectionsOf } from "@/lib/clinical/copy-forward";
import type {
  CopyForwardProvenance,
  CopyForwardSectionKey,
  CopyForwardSections,
  CopyForwardSource,
} from "@/lib/clinical/copy-forward";
import type { SoapDraft } from "./soap-draft";

type SectionValue = CopyForwardSections[CopyForwardSectionKey];
export type CopyMode = "replace" | "append";

const MAX_SECONDARY_CODES = 20;

/** Sections whose copied content can go after what the doctor already wrote. */
const APPENDABLE_SECTIONS: ReadonlySet<CopyForwardSectionKey> = new Set<CopyForwardSectionKey>([
  "subjective",
  "objective",
  "assessment",
  "plan",
  "physicalExam",
  "triggers",
  "anaphylaxisActionPlan",
]);

export function canAppendSection(key: CopyForwardSectionKey): boolean {
  return APPENDABLE_SECTIONS.has(key);
}

/** The current content of a copyable section of the draft. */
export function readDraftSection(draft: SoapDraft, key: CopyForwardSectionKey): SectionValue {
  switch (key) {
    case "subjective":
    case "objective":
    case "plan":
      return draft[key];
    case "assessment":
      return {
        text: draft.assessment,
        primaryCid10Code: draft.primaryCid10Code,
        secondaryCid10Codes: [...draft.secondaryCid10Codes],
      };
    default:
      return specialtySectionsOf(draft.specialtyPayload)[key];
  }
}

export function isDraftSectionEmpty(draft: SoapDraft, key: CopyForwardSectionKey): boolean {
  return isCopyForwardValueEmpty(readDraftSection(draft, key));
}

function appendText(current: string | null | undefined, addition: string | null | undefined): string {
  const base = current ?? "";
  const extra = (addition ?? "").trim();
  if (extra.length === 0) {
    return base;
  }
  if (base.trim().length === 0) {
    return extra;
  }
  return base.endsWith("\n") ? `${base}${extra}` : `${base}\n${extra}`;
}

function unique(values: readonly string[]): string[] {
  return [...new Set(values)];
}

function withSpecialtySection(draft: SoapDraft, key: CopyForwardSectionKey, value: SectionValue): SoapDraft {
  const current = draft.specialtyPayload;
  // A v1 payload keeps its fields flat; a later version keeps them under `values`.
  const payload = specialtyPayloadSchema.parse(
    current.schemaVersion === 1
      ? { ...current, [key]: value }
      : { ...current, values: { ...current.values, [key]: value } },
  );
  return { ...draft, specialtyPayload: payload };
}

function withContent(draft: SoapDraft, key: CopyForwardSectionKey, source: CopyForwardSections, mode: CopyMode): SoapDraft {
  const append = mode === "append" && canAppendSection(key);
  switch (key) {
    case "subjective":
    case "objective":
    case "plan": {
      const copied = source[key] ?? "";
      return { ...draft, [key]: append ? appendText(draft[key], copied) : copied };
    }
    case "assessment": {
      const copied = source.assessment;
      if (copied === undefined) {
        return draft;
      }
      if (!append) {
        return {
          ...draft,
          assessment: copied.text ?? "",
          primaryCid10Code: copied.primaryCid10Code,
          secondaryCid10Codes: copied.secondaryCid10Codes.slice(0, MAX_SECONDARY_CODES),
        };
      }
      const primary = draft.primaryCid10Code ?? copied.primaryCid10Code;
      const secondary = unique([
        ...draft.secondaryCid10Codes,
        ...(copied.primaryCid10Code === null ? [] : [copied.primaryCid10Code]),
        ...copied.secondaryCid10Codes,
      ]).filter((code) => code !== primary);
      return {
        ...draft,
        assessment: appendText(draft.assessment, copied.text),
        primaryCid10Code: primary,
        secondaryCid10Codes: secondary.slice(0, MAX_SECONDARY_CODES),
      };
    }
    case "triggers": {
      const copied = source.triggers ?? [];
      const current = specialtySectionsOf(draft.specialtyPayload).triggers ?? [];
      return withSpecialtySection(draft, key, append ? unique([...current, ...copied]) : copied);
    }
    case "physicalExam":
    case "anaphylaxisActionPlan": {
      const copied = source[key] ?? null;
      const current = specialtySectionsOf(draft.specialtyPayload)[key];
      return withSpecialtySection(draft, key, append ? appendText(current, copied) : copied);
    }
    case "immunotherapyProtocol":
    case "examType":
    case "equipment":
    case "probe":
      return withSpecialtySection(draft, key, source[key]);
  }
}

/**
 * Copies one section of the source into the draft and records its provenance, not yet
 * reviewed. Provenance names one source: a copy from a newer source starts it afresh.
 */
export function applyCopiedSection(
  draft: SoapDraft,
  key: CopyForwardSectionKey,
  source: CopyForwardSource,
  mode: CopyMode,
  copiedAt: string,
): SoapDraft {
  if (isCopyForwardValueEmpty(source.sections[key])) {
    return draft;
  }
  const previous =
    draft.copyForward?.sourceRecordId === source.sourceRecordId ? draft.copyForward.sections : [];
  const copyForward: CopyForwardProvenance = {
    sourceRecordId: source.sourceRecordId,
    sections: [
      ...previous.filter((section) => section.key !== key),
      { key, copiedAt, editedAfterCopy: false },
    ],
  };
  return { ...withContent(draft, key, source.sections, mode), copyForward };
}

/** Marks as reviewed each copied section whose content changed between two drafts. */
export function markEditedSections(previous: SoapDraft, next: SoapDraft): SoapDraft {
  const provenance = next.copyForward;
  if (provenance === null || provenance.sections.every((section) => section.editedAfterCopy)) {
    return next;
  }
  let changed = false;
  const sections = provenance.sections.map((section) => {
    if (
      section.editedAfterCopy ||
      JSON.stringify(readDraftSection(previous, section.key)) === JSON.stringify(readDraftSection(next, section.key))
    ) {
      return section;
    }
    changed = true;
    return { ...section, editedAfterCopy: true };
  });
  return changed ? { ...next, copyForward: { ...provenance, sections } } : next;
}

/** The copied sections the doctor has not edited yet, for the signature warning. */
export function uneditedCopiedSections(draft: SoapDraft): readonly CopyForwardSectionKey[] {
  return (draft.copyForward?.sections ?? []).filter((section) => !section.editedAfterCopy).map((section) => section.key);
}
