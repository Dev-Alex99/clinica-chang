"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { Field } from "@/components/ui/field";
import { PlusIcon } from "@/components/ui/icons";
import { EntryList } from "./entry-list";
import { readOptionalString, readStringArray } from "./prescription-draft";
import type { UltrasoundDocumentPrefill } from "./ultrasound/ultrasound-report-prefill";

interface UltrasoundText {
  readonly examTitle: string;
  readonly examDate: string;
  readonly equipment: string;
  readonly clinicalIndication: string;
  readonly technique: string;
  readonly impression: string;
  readonly observations: string;
}

const EMPTY_TEXT: UltrasoundText = {
  examTitle: "",
  examDate: "",
  equipment: "",
  clinicalIndication: "",
  technique: "",
  impression: "",
  observations: "",
};

/** The fields a template saves and applies (the exam date belongs to the visit). */
const TEMPLATE_KEYS = [
  "examTitle",
  "equipment",
  "clinicalIndication",
  "technique",
  "impression",
  "observations",
] as const;

/** The Laudo de Ultrassonografia being written: its structured fields and findings. */
export interface UltrasoundReportDraft {
  readonly text: UltrasoundText;
  readonly set: (change: Partial<UltrasoundText>) => void;
  readonly findings: readonly string[];
  readonly findingInput: string;
  readonly setFindingInput: (value: string) => void;
  readonly addFinding: () => void;
  readonly removeFinding: (index: number) => void;
  /** The findings to issue or save: the list plus one still typed. */
  readonly effectiveFindings: () => readonly string[];
  readonly hasStructuredContent: boolean;
  readonly hasInput: boolean;
  readonly payloadFields: () => Readonly<Record<string, unknown>>;
  readonly templateContent: () => Readonly<Record<string, unknown>>;
  readonly applyTemplate: (content: Readonly<Record<string, unknown>>) => void;
  /** Fills every field from the prontuário's ultrasound report, dated `examDate`. */
  readonly prefill: (prefill: UltrasoundDocumentPrefill, examDate: string) => void;
  readonly reset: () => void;
}

export function useUltrasoundReportDraft(): UltrasoundReportDraft {
  const [text, setText] = useState<UltrasoundText>(EMPTY_TEXT);
  const [findings, setFindings] = useState<readonly string[]>([]);
  const [findingInput, setFindingInput] = useState("");
  const typed = findingInput.trim();
  const effectiveFindings = (): readonly string[] =>
    typed.length > 0 ? [...findings, typed] : findings;

  return {
    text,
    set: (change) => {
      setText((prev) => ({ ...prev, ...change }));
    },
    findings,
    findingInput,
    setFindingInput,
    addFinding: () => {
      if (typed.length === 0) return;
      setFindings((prev) => [...prev, typed]);
      setFindingInput("");
    },
    removeFinding: (index) => {
      setFindings((prev) => prev.filter((_, idx) => idx !== index));
    },
    effectiveFindings,
    hasStructuredContent:
      findings.length > 0 || typed.length > 0 || text.impression.trim().length > 0,
    hasInput:
      findings.length > 0 ||
      typed.length > 0 ||
      Object.values(text).some((value) => value.trim().length > 0),
    payloadFields: () => {
      const trimmed = Object.entries(text)
        .map(([key, value]) => [key, value.trim()] as const)
        .filter(([, value]) => value.length > 0);
      const list = effectiveFindings();
      return { ...Object.fromEntries(trimmed), ...(list.length > 0 ? { findings: list } : {}) };
    },
    templateContent: () => ({
      ...Object.fromEntries(TEMPLATE_KEYS.map((key) => [key, text[key].trim()])),
      findings: effectiveFindings(),
    }),
    applyTemplate: (content) => {
      const saved = Object.fromEntries(
        TEMPLATE_KEYS.flatMap((key) => {
          const value = readOptionalString(content, key);
          return value === null ? [] : [[key, value] as const];
        }),
      );
      setText((prev) => ({ ...prev, ...saved }));
      const savedFindings = readStringArray(content, "findings");
      if (savedFindings !== null) setFindings(savedFindings);
    },
    prefill: (prefill, examDate) => {
      setText({
        examTitle: prefill.examTitle,
        examDate,
        clinicalIndication: prefill.clinicalIndication,
        equipment: prefill.equipment,
        technique: prefill.equipment,
        impression: prefill.impression,
        observations: prefill.observations,
      });
      setFindings(prefill.findings);
    },
    reset: () => {
      setText(EMPTY_TEXT);
      setFindings([]);
      setFindingInput("");
    },
  };
}

function TextField({
  label,
  value,
  onChange,
  placeholder,
}: {
  readonly label: string;
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly placeholder: string;
}) {
  return (
    <Field label={label}>
      {(control) => (
        <input
          {...control}
          type="text"
          value={value}
          onChange={(event) => {
            onChange(event.target.value);
          }}
          placeholder={placeholder}
        />
      )}
    </Field>
  );
}

/** The structured fields of a Laudo de Ultrassonografia. */
export function UltrasoundReportFields({ draft }: { readonly draft: UltrasoundReportDraft }) {
  const { text, set } = draft;
  return (
    <div className="@container space-y-3">
      <TextField
        label="Exame realizado"
        value={text.examTitle}
        onChange={(examTitle) => {
          set({ examTitle });
        }}
        placeholder="Ultrassonografia de abdome total"
      />
      <div className="grid gap-3 @sm:grid-cols-2">
        <Field label="Data do exame">
          {(control) => (
            <DateField
              {...control}
              value={text.examDate}
              onValueChange={(examDate) => {
                set({ examDate });
              }}
            />
          )}
        </Field>
        <TextField
          label="Equipamento"
          value={text.equipment}
          onChange={(equipment) => {
            set({ equipment });
          }}
          placeholder="GE Logiq, transdutor convexo"
        />
      </div>
      <TextField
        label="Indicação clínica"
        value={text.clinicalIndication}
        onChange={(clinicalIndication) => {
          set({ clinicalIndication });
        }}
        placeholder="Dor em hipocôndrio direito"
      />
      <TextField
        label="Técnica / equipamento"
        value={text.technique}
        onChange={(technique) => {
          set({ technique });
        }}
        placeholder="Transdutor convexo 3,5 MHz"
      />

      <EntryList
        legend="Achados estruturados"
        entries={draft.findings}
        onRemove={draft.removeFinding}
      >
        <div className="flex flex-wrap items-start gap-2">
          <input
            type="text"
            aria-label="Novo achado"
            value={draft.findingInput}
            onChange={(event) => {
              draft.setFindingInput(event.target.value);
            }}
            onKeyDown={(event) => {
              if (event.nativeEvent.isComposing || event.keyCode === 229) return;
              if (event.key === "Enter") {
                event.preventDefault();
                draft.addFinding();
              }
            }}
            placeholder="Fígado: dimensões e ecotextura normais"
            className="block min-w-0 grow basis-48 rounded-md border border-neutral-300 bg-white px-3 py-2 text-sm text-neutral-900 placeholder:text-neutral-500 focus-visible:border-primary-600 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent-600 pointer-coarse:min-h-11"
          />
          <Button variant="secondary" icon={<PlusIcon />} onClick={draft.addFinding}>
            Adicionar achado
          </Button>
        </div>
      </EntryList>

      <Field label="Impressão diagnóstica / conclusão">
        {(control) => (
          <textarea
            {...control}
            rows={2}
            value={text.impression}
            onChange={(event) => {
              set({ impression: event.target.value });
            }}
            placeholder="Conclusão diagnóstica do exame…"
          />
        )}
      </Field>
      <TextField
        label="Recomendações / observações"
        value={text.observations}
        onChange={(observations) => {
          set({ observations });
        }}
        placeholder="Correlação clínica, seguimento…"
      />
    </div>
  );
}
