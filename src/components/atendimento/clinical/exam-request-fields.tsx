"use client";

import { useMemo, useState } from "react";
import { AutocompleteInput } from "@/components/shared/autocomplete-input";
import { Button } from "@/components/ui/button";
import { PlusIcon } from "@/components/ui/icons";
import { searchExams } from "@/lib/catalogs/br-clinical-catalogs";
import type { BrExamCatalogItem } from "@/lib/catalogs/br-clinical-catalogs";
import { EntryList } from "./entry-list";
import { readStringArray } from "./prescription-draft";

/** The exams of a Solicitação de Exames being written. */
export interface ExamRequestDraft {
  readonly exams: readonly string[];
  readonly input: string;
  readonly setInput: (value: string) => void;
  /** Adds what is typed in the search, unless it is empty. */
  readonly addTyped: () => void;
  /** Adds a catalog exam once, whatever its case. */
  readonly addFromCatalog: (item: BrExamCatalogItem) => void;
  readonly remove: (index: number) => void;
  /** The list to issue or save: the exams plus one still typed in the search. */
  readonly effectiveExams: () => readonly string[];
  readonly hasStructuredContent: boolean;
  readonly hasInput: boolean;
  readonly applyTemplate: (content: Readonly<Record<string, unknown>>) => void;
  readonly reset: () => void;
}

export function useExamRequestDraft(): ExamRequestDraft {
  const [exams, setExams] = useState<readonly string[]>([]);
  const [input, setInput] = useState("");
  const typed = input.trim();

  return {
    exams,
    input,
    setInput,
    addTyped: () => {
      if (typed.length === 0) return;
      setExams((prev) => [...prev, typed]);
      setInput("");
    },
    addFromCatalog: (item) => {
      setExams((prev) => {
        const name = item.name.trim().toLowerCase();
        return prev.some((existing) => existing.trim().toLowerCase() === name)
          ? prev
          : [...prev, item.name];
      });
      setInput("");
    },
    remove: (index) => {
      setExams((prev) => prev.filter((_, idx) => idx !== index));
    },
    effectiveExams: () => (typed.length > 0 ? [...exams, typed] : exams),
    hasStructuredContent: exams.length > 0 || typed.length > 0,
    hasInput: exams.length > 0 || typed.length > 0,
    applyTemplate: (content) => {
      const saved = readStringArray(content, "exams");
      if (saved !== null) setExams(saved);
    },
    reset: () => {
      setExams([]);
      setInput("");
    },
  };
}

/** The exam list of a Solicitação de Exames, built from the catalog or free text. */
export function ExamRequestFields({ draft }: { readonly draft: ExamRequestDraft }) {
  const suggestions = useMemo(() => searchExams(draft.input, 10), [draft.input]);
  return (
    <EntryList legend="Exames solicitados" entries={draft.exams} onRemove={draft.remove}>
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 grow basis-48">
          <AutocompleteInput<BrExamCatalogItem>
            value={draft.input}
            onChange={draft.setInput}
            items={suggestions}
            onSelect={draft.addFromCatalog}
            getSearchText={(item) => item.category}
            placeholder="Hemograma, TSH, glicemia…"
            ariaLabel="Buscar exame no catálogo"
            renderOption={(item) => (
              <div className="flex items-center justify-between gap-2">
                <span className="truncate text-sm text-neutral-900">{item.name}</span>
                <span className="shrink-0 text-xs text-neutral-600">{item.category}</span>
              </div>
            )}
          />
        </div>
        <Button variant="secondary" icon={<PlusIcon />} onClick={draft.addTyped}>
          Adicionar exame
        </Button>
      </div>
    </EntryList>
  );
}
