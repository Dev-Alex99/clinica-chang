"use client";

import { memo, useCallback } from "react";
import type { ReactNode } from "react";
import { CodeAutocomplete } from "./code-autocomplete";
import { useDraftField } from "./draft-store";
import type { DraftStore } from "./draft-store";
import { appendDictatedText } from "./text-append";
import { formatDateTimeBahia } from "./types";
import { VitalSignsSection } from "./vital-signs-section";
import { VoiceDictationButton } from "./voice-dictation-button";

type SoapTextField = "subjective" | "objective" | "assessment" | "plan";

const SOAP_SECTIONS: readonly {
  readonly field: SoapTextField;
  readonly label: string;
  readonly dictationLabel: string;
  readonly placeholder: string;
}[] = [
  {
    field: "subjective",
    label: "S — Subjetivo",
    dictationLabel: "Ditar campo Subjetivo",
    placeholder: "Queixa principal, história da doença atual, sintomas relatados pelo paciente...",
  },
  {
    field: "objective",
    label: "O — Objetivo",
    dictationLabel: "Ditar campo Objetivo",
    placeholder: "Achados do exame físico, sinais vitais, resultados de exames trazidos...",
  },
  {
    field: "assessment",
    label: "A — Avaliação",
    dictationLabel: "Ditar campo Avaliação",
    placeholder: "Hipóteses diagnósticas, raciocínio clínico e evolução do quadro...",
  },
  {
    field: "plan",
    label: "P — Plano Terapêutico",
    dictationLabel: "Ditar campo Plano Terapêutico",
    placeholder: "Conduta, prescrições, exames solicitados, orientações e seguimento...",
  },
];

interface SoapEditorProps {
  readonly store: DraftStore;
  readonly patientId: string;
  /** `YYYY-MM-DD`, for the head circumference of patients under two. */
  readonly patientBirthDate: string;
  readonly isSigned: boolean;
  /** `updatedAt` of the saved draft, or `null` before the first save and once signed. */
  readonly draftUpdatedAt: string | null;
}

/** The SOAP sections and their codes. Each section re-renders only when its own text changes. */
export const SoapEditor = memo(function SoapEditor({
  store,
  patientId,
  patientBirthDate,
  isSigned,
  draftUpdatedAt,
}: SoapEditorProps) {
  return (
    <section
      aria-labelledby="soap-editor-title"
      className="rounded-2xl border border-[#C3E7EC] bg-white p-4 shadow-2xs"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-[#E6F6F8] pb-2.5">
        <div>
          <h2 id="soap-editor-title" className="text-sm font-bold text-[#263547]">
            Evolução Clínica (SOAP)
          </h2>
          <p className="text-xs text-[#263547]/70">
            {isSigned
              ? "Visualização somente leitura do prontuário assinado."
              : "Salve como rascunho durante a consulta e assine ao concluir."}
          </p>
        </div>
        {draftUpdatedAt !== null && (
          <span className="rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-amber-800">
            Rascunho • {formatDateTimeBahia(draftUpdatedAt)}
          </span>
        )}
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        {SOAP_SECTIONS.map((section) => (
          <SoapSection
            key={section.field}
            store={store}
            field={section.field}
            label={section.label}
            dictationLabel={section.dictationLabel}
            placeholder={section.placeholder}
            disabled={isSigned}
          >
            {section.field === "objective" && (
              <VitalSignsSection
                store={store}
                patientId={patientId}
                patientBirthDate={patientBirthDate}
                disabled={isSigned}
              />
            )}
          </SoapSection>
        ))}
      </div>

      <SoapCodes store={store} disabled={isSigned} />
    </section>
  );
});

interface SoapSectionProps {
  readonly store: DraftStore;
  readonly field: SoapTextField;
  readonly label: string;
  readonly dictationLabel: string;
  readonly placeholder: string;
  readonly disabled: boolean;
  /** Structured fields of the section, under its text (the vital signs of O). */
  readonly children?: ReactNode;
}

function SoapSection({
  store,
  field,
  label,
  dictationLabel,
  placeholder,
  disabled,
  children,
}: SoapSectionProps) {
  const value = useDraftField(store, field);
  const inputId = `soap-${field}`;
  const handleTranscript = useCallback(
    (chunk: string): void => {
      store.updateField(field, (previous) => appendDictatedText(previous, chunk));
    },
    [store, field],
  );

  return (
    <div>
      <div className="mb-1 flex items-center justify-between gap-2">
        <label
          htmlFor={inputId}
          className="block text-xs font-bold uppercase tracking-wide text-[#1E7A84]"
        >
          {label}
        </label>
        {!disabled && (
          <VoiceDictationButton ariaLabel={dictationLabel} onTranscript={handleTranscript} />
        )}
      </div>
      <textarea
        id={inputId}
        rows={4}
        disabled={disabled}
        value={value}
        onChange={(event) => {
          store.setField(field, event.target.value);
        }}
        placeholder={placeholder}
        className="w-full rounded-xl border border-[#C3E7EC] px-3 py-2 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF] disabled:bg-slate-50"
      />
      {children !== undefined && children !== false && <div className="mt-2">{children}</div>}
    </div>
  );
}

interface SoapCodesProps {
  readonly store: DraftStore;
  readonly disabled: boolean;
}

/** CID-10 and CIAP-2 codes of the draft. */
function SoapCodes({ store, disabled }: SoapCodesProps) {
  const primaryCid10Code = useDraftField(store, "primaryCid10Code");
  const secondaryCid10Codes = useDraftField(store, "secondaryCid10Codes");
  const ciap2Codes = useDraftField(store, "ciap2Codes");

  return (
    <div className="mt-4 grid gap-3 border-t border-[#E6F6F8] pt-3 md:grid-cols-3">
      <CodeAutocomplete
        system="CID10"
        label="CID-10 Principal"
        placeholder="Buscar CID-10 (ex.: J30, asma)..."
        selectedCodes={primaryCid10Code !== null ? [primaryCid10Code] : []}
        maxCodes={1}
        disabled={disabled}
        onAddCode={(code) => {
          store.setField("primaryCid10Code", code);
        }}
        onRemoveCode={() => {
          store.setField("primaryCid10Code", null);
        }}
      />

      <CodeAutocomplete
        system="CID10"
        label="CID-10 Secundários"
        placeholder="Adicionar CID-10 secundário..."
        selectedCodes={secondaryCid10Codes}
        disabled={disabled}
        onAddCode={(code) => {
          store.updateField("secondaryCid10Codes", (codes) =>
            codes.includes(code) ? codes : [...codes, code],
          );
        }}
        onRemoveCode={(code) => {
          store.updateField("secondaryCid10Codes", (codes) => codes.filter((c) => c !== code));
        }}
      />

      <CodeAutocomplete
        system="CIAP2"
        label="Códigos CIAP-2"
        placeholder="Buscar CIAP-2 (ex.: R97, tosse)..."
        selectedCodes={ciap2Codes}
        disabled={disabled}
        onAddCode={(code) => {
          store.updateField("ciap2Codes", (codes) =>
            codes.includes(code) ? codes : [...codes, code],
          );
        }}
        onRemoveCode={(code) => {
          store.updateField("ciap2Codes", (codes) => codes.filter((c) => c !== code));
        }}
      />
    </div>
  );
}
