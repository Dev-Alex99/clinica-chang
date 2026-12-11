"use client";

import { memo, useState } from "react";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import {
  COPY_FORWARD_SECTION_LABELS,
  isCopyForwardValueEmpty,
  SPECIALTY_COPY_FORWARD_SECTIONS,
} from "@/lib/clinical/copy-forward";
import type { CopyForwardSectionKey, CopyForwardSource } from "@/lib/clinical/copy-forward";
import type { MedicalFormKey } from "@/lib/clinical/specialty-form-key";
import { applyCopiedSection, canAppendSection, isDraftSectionEmpty } from "./copy-forward-draft";
import type { CopyMode } from "./copy-forward-draft";
import { useDraftField } from "./draft-store";
import type { DraftStore } from "./draft-store";
import { BAHIA_TIMEZONE } from "./types";

const DATE_FORMAT = new Intl.DateTimeFormat("pt-BR", {
  timeZone: BAHIA_TIMEZONE,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

function formatSourceDate(iso: string): string {
  return DATE_FORMAT.format(new Date(iso));
}

interface CopyForwardControlProps {
  readonly store: DraftStore;
  readonly sectionKey: CopyForwardSectionKey;
  /** The last signed consultation, or `null` when there is none (no button). */
  readonly source: CopyForwardSource | null;
  readonly disabled: boolean;
}

/**
 * "Copiar da última consulta (dd/mm/aaaa)" for one section, and its "Copiado — revise" badge
 * until the doctor edits the section (spec 03, D7). Written text is never lost without asking.
 */
export const CopyForwardControl = memo(function CopyForwardControl({
  store,
  sectionKey,
  source,
  disabled,
}: CopyForwardControlProps) {
  const provenance = useDraftField(store, "copyForward");
  const [isConfirming, setIsConfirming] = useState(false);
  if (disabled) {
    return null;
  }
  const label = COPY_FORWARD_SECTION_LABELS[sectionKey];
  const copied = provenance?.sections.find((section) => section.key === sectionKey);
  const needsReview = copied !== undefined && !copied.editedAfterCopy;
  const canCopy = source !== null && !isCopyForwardValueEmpty(source.sections[sectionKey]);
  if (!needsReview && !canCopy) {
    return null;
  }

  function copy(mode: CopyMode): void {
    setIsConfirming(false);
    if (source !== null) {
      store.replace(
        applyCopiedSection(store.getSnapshot(), sectionKey, source, mode, new Date().toISOString()),
      );
    }
  }

  const buttonText =
    source === null ? "" : `Copiar da última consulta (${formatSourceDate(source.signedAt)})`;
  const author =
    source !== null && provenance?.sourceRecordId === source.sourceRecordId
      ? `de ${source.professionalName}, ${formatSourceDate(source.signedAt)}`
      : null;

  return (
    <span className="flex flex-wrap items-center gap-1">
      {needsReview && (
        <span className="rounded-full border border-warning-300 bg-warning-50 px-2 py-0.5 text-[11px] font-semibold text-warning-900">
          <span>Copiado — revise</span>
          {author !== null && <span className="font-normal"> ({author})</span>}
        </span>
      )}
      {canCopy && source !== null && (
        <button
          type="button"
          aria-label={`${buttonText} — ${label}`}
          title={`Copiar de ${source.professionalName} (${source.specialtyNamePt})`}
          onClick={() => {
            if (isDraftSectionEmpty(store.getSnapshot(), sectionKey)) {
              copy("replace");
            } else {
              setIsConfirming(true);
            }
          }}
          className="min-h-7 rounded-md border border-neutral-200 px-1.5 py-0.5 text-[11px] font-semibold text-primary-700 hover:bg-primary-50"
        >
          {buttonText}
        </button>
      )}
      {isConfirming && (
        <ConfirmDialog
          title={`Copiar ${label} da última consulta`}
          message={`A seção ${label} já tem conteúdo. Substitua-o pelo da consulta anterior${
            canAppendSection(sectionKey) ? " ou acrescente o texto copiado ao final" : ""
          }.`}
          confirmLabel="Substituir"
          onConfirm={() => {
            copy("replace");
          }}
          onCancel={() => {
            setIsConfirming(false);
          }}
          secondaryAction={
            canAppendSection(sectionKey)
              ? {
                  label: "Acrescentar ao final",
                  onSelect: () => {
                    copy("append");
                  },
                }
              : undefined
          }
        />
      )}
    </span>
  );
});

interface SpecialtyCopyForwardStripProps {
  readonly store: DraftStore;
  readonly formKey: MedicalFormKey;
  readonly source: CopyForwardSource | null;
  readonly disabled: boolean;
}

/** The copy controls of the specialty sections the form declares, above the specialty form. */
export const SpecialtyCopyForwardStrip = memo(function SpecialtyCopyForwardStrip({
  store,
  formKey,
  source,
  disabled,
}: SpecialtyCopyForwardStripProps) {
  const provenance = useDraftField(store, "copyForward");
  const keys = SPECIALTY_COPY_FORWARD_SECTIONS[formKey].filter(
    (key) =>
      (source !== null && !isCopyForwardValueEmpty(source.sections[key])) ||
      (provenance?.sections.some((section) => section.key === key && !section.editedAfterCopy) ??
        false),
  );
  if (disabled || keys.length === 0) {
    return null;
  }
  return (
    <section
      aria-label="Copiar seções da especialidade da última consulta"
      className="rounded-2xl border border-neutral-200 bg-white px-4 py-2.5 shadow-2xs"
    >
      <ul className="flex flex-col gap-1.5">
        {keys.map((key) => (
          <li
            key={key}
            className="flex flex-wrap items-center justify-between gap-2 text-xs text-neutral-900"
          >
            <span className="font-semibold">{COPY_FORWARD_SECTION_LABELS[key]}</span>
            <CopyForwardControl
              store={store}
              sectionKey={key}
              source={source}
              disabled={disabled}
            />
          </li>
        ))}
      </ul>
    </section>
  );
});
