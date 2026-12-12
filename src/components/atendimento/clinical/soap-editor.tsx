"use client";

import { memo, useCallback } from "react";
import type { BiologicalSex } from "@/db/schema/enums";
import type { CopyForwardSource } from "@/lib/clinical/copy-forward";
import { CodeAutocomplete } from "./code-autocomplete";
import { CopyForwardControl } from "./copy-forward-controls";
import type { ClinicalCodes } from "./clinical-codes";
import type { PromoteCode } from "./promote-code";
import { useDraftField } from "./draft-store";
import type { DraftStore } from "./draft-store";
import { SoapSnippetField } from "./soap-snippet-field";
import { useSoapSnippets } from "./soap-snippets";
import type { SoapTextField } from "./soap-snippets";
import { formatDateTimeBahia } from "./types";
import { TriageCard } from "./triage-card";
import { VitalSignsSection } from "./vital-signs-section";
import { ManageTemplatesLink } from "../templates/manage-templates-link";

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
  /** For the reception triage card in the vital signs of O. */
  readonly encounterId: string;
  /** `YYYY-MM-DD`, for the head circumference of patients under two. */
  readonly patientBirthDate: string;
  /** For the warning on a CID-10 restricted to the other sex. */
  readonly patientSex: BiologicalSex;
  readonly isSigned: boolean;
  /** `updatedAt` of the saved draft, or `null` before the first save and once signed. */
  readonly draftUpdatedAt: string | null;
  /** Promotes a code chip to an active problem of the patient (spec 03, D4). */
  readonly onPromoteCode?: PromoteCode;
  /** The last signed consultation to copy sections from (spec 03, D7); `null` offers no copy. */
  readonly copySource?: CopyForwardSource | null;
}

/** The SOAP sections and their codes. Each section re-renders only when its own text changes. */
export const SoapEditor = memo(function SoapEditor({
  store,
  encounterId,
  patientBirthDate,
  patientSex,
  isSigned,
  draftUpdatedAt,
  onPromoteCode,
  copySource = null,
}: SoapEditorProps) {
  const { snippets, reload } = useSoapSnippets(!isSigned);
  return (
    <section
      aria-labelledby="soap-editor-title"
      className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-2xs"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-neutral-100 pb-2.5">
        <div>
          <h2 id="soap-editor-title" className="text-sm font-bold text-neutral-900">
            Evolução Clínica (SOAP)
          </h2>
          <p className="text-xs text-neutral-900/70">
            {isSigned
              ? "Visualização somente leitura do prontuário assinado."
              : "Salve como rascunho durante a consulta e assine ao concluir."}
          </p>
        </div>
        {!isSigned && (
          <span className="text-xs text-neutral-900/70">
            {snippets.length > 0 && (
              <>
                <span>
                  {snippets.length === 1
                    ? "1 trecho SOAP disponível"
                    : `${snippets.length} trechos SOAP disponíveis`}
                </span>
                {" · Ctrl+Espaço ou .atalho + Tab · "}
              </>
            )}
            <ManageTemplatesLink />
          </span>
        )}
        {draftUpdatedAt !== null && (
          <span className="rounded-full border border-warning-300 bg-warning-50 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-warning-800">
            Rascunho • {formatDateTimeBahia(draftUpdatedAt)}
          </span>
        )}
      </div>

      <div className="grid gap-3 md:grid-cols-2">
        {SOAP_SECTIONS.map((section) => (
          <SoapSnippetField
            key={section.field}
            store={store}
            field={section.field}
            label={section.label}
            dictationLabel={section.dictationLabel}
            placeholder={section.placeholder}
            disabled={isSigned}
            snippets={snippets}
            onSnippetSaved={reload}
            labelAccessory={
              <CopyForwardControl
                store={store}
                sectionKey={section.field}
                source={copySource}
                disabled={isSigned}
              />
            }
          >
            {section.field === "objective" && (
              <TriageCard store={store} encounterId={encounterId} disabled={isSigned} />
            )}
            {section.field === "objective" && (
              <VitalSignsSection
                store={store}
                patientBirthDate={patientBirthDate}
                disabled={isSigned}
              />
            )}
          </SoapSnippetField>
        ))}
      </div>

      <SoapCodes
        store={store}
        disabled={isSigned}
        onPromote={onPromoteCode}
        patientSex={patientSex}
      />
    </section>
  );
});

interface SoapCodesProps {
  readonly store: DraftStore;
  readonly disabled: boolean;
  readonly onPromote: PromoteCode | undefined;
  readonly patientSex: BiologicalSex;
}

/** CID-10 and CIAP-2 codes of the draft. */
function SoapCodes({ store, disabled, onPromote, patientSex }: SoapCodesProps) {
  const primaryCid10Code = useDraftField(store, "primaryCid10Code");
  const secondaryCid10Codes = useDraftField(store, "secondaryCid10Codes");
  const ciap2Codes = useDraftField(store, "ciap2Codes");

  const codes: ClinicalCodes = { primaryCid10Code, secondaryCid10Codes, ciap2Codes };
  const handleChange = useCallback(
    (next: ClinicalCodes): void => {
      store.setField("primaryCid10Code", next.primaryCid10Code);
      store.setField("secondaryCid10Codes", next.secondaryCid10Codes);
      store.setField("ciap2Codes", next.ciap2Codes);
    },
    [store],
  );

  return (
    <div className="mt-4 border-t border-neutral-100 pt-3">
      <CodeAutocomplete
        codes={codes}
        disabled={disabled}
        onChange={handleChange}
        onPromote={onPromote}
        patientSex={patientSex}
      />
    </div>
  );
}
