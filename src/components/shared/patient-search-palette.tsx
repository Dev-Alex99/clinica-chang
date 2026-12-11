"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent } from "react";
import { z } from "zod";
import { apiFetch } from "@/lib/client/api-fetch";
import { useShortcuts } from "@/lib/client/shortcuts/use-shortcuts";
import { formatAgeLabel } from "@/lib/patients/age-label";
import { maskCpf } from "@/lib/patients/cpf-mask";
import { ModalDialog } from "./modal-dialog";

/** Who searches: a clinician opens the chart, reception opens the patient's record at the front desk. */
export type PatientSearchAudience = "CLINICIAN" | "RECEPTION";

const MIN_QUERY_LENGTH = 3;
const DEBOUNCE_MS = 250;
const RESULT_LIMIT = 8;
const TITLE_ID = "patient-search-title";

const searchResponseSchema = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      fullName: z.string(),
      socialName: z.string().nullable(),
      birthDate: z.string(),
      cpf: z.string().nullable(),
    }),
  ),
});

type SearchResult = z.infer<typeof searchResponseSchema>["data"][number];

const chartAccessResponseSchema = z.object({
  data: z.discriminatedUnion("basis", [
    z.object({ basis: z.literal("ASSIGNED_ENCOUNTER"), encounterId: z.string() }),
    z.object({ basis: z.literal("GRANT") }),
    z.object({ basis: z.literal("NONE") }),
  ]),
});

function displayName(result: SearchResult): string {
  const social = result.socialName?.trim() ?? "";
  return social.length > 0 ? social : result.fullName;
}

/** Where Enter takes this audience for this patient. */
async function destinationOf(audience: PatientSearchAudience, patientId: string): Promise<string> {
  const chart = `/pacientes/${patientId}/prontuario`;
  if (audience === "RECEPTION") {
    return `/recepcao?paciente=${patientId}`;
  }
  try {
    const response = await apiFetch(`/api/v1/patients/${patientId}/chart-access`, {
      cache: "no-store",
    });
    const parsed = chartAccessResponseSchema.safeParse(await response.json());
    if (response.ok && parsed.success && parsed.data.data.basis === "ASSIGNED_ENCOUNTER") {
      return `/atendimento/${parsed.data.data.encounterId}`;
    }
  } catch {
    // The read-only chart asks for whatever it needs.
  }
  return chart;
}

/**
 * The global patient search (spec 03, D5): `Ctrl+K`, or `/` outside a text field. Searches name,
 * CPF, CNS or phone from three characters on, through `GET /api/v1/patients` (audited there).
 */
export function PatientSearchPalette({ audience }: { readonly audience: PatientSearchAudience }) {
  const router = useRouter();
  const listboxId = useId();
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<readonly SearchResult[]>([]);
  const [activeIndex, setActiveIndex] = useState(0);
  const [status, setStatus] = useState<"idle" | "loading" | "error">("idle");
  const returnFocusRef = useRef<HTMLElement | null>(null);

  function open(): void {
    if (isOpen) {
      return;
    }
    returnFocusRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setQuery("");
    setResults([]);
    setActiveIndex(0);
    setStatus("idle");
    setIsOpen(true);
  }

  function close(): void {
    setIsOpen(false);
  }

  useShortcuts(
    "GLOBAL",
    { patientSearch: open, patientSearchSlash: open },
    { ownDialog: "patient-search" },
  );

  useEffect(() => {
    if (!isOpen) {
      returnFocusRef.current?.focus();
      returnFocusRef.current = null;
    }
  }, [isOpen]);

  useEffect(() => {
    const term = query.trim();
    if (!isOpen || term.length < MIN_QUERY_LENGTH) {
      setResults([]);
      return;
    }
    let isCurrent = true;
    const timer = setTimeout(() => {
      setStatus("loading");
      const params = new URLSearchParams({ q: term, limit: String(RESULT_LIMIT) });
      void apiFetch(`/api/v1/patients?${params.toString()}`, { cache: "no-store" })
        .then(async (response) => {
          const parsed = searchResponseSchema.safeParse(await response.json());
          if (!isCurrent) {
            return;
          }
          if (!response.ok || !parsed.success) {
            setStatus("error");
            return;
          }
          setResults(parsed.data.data);
          setActiveIndex(0);
          setStatus("idle");
        })
        .catch(() => {
          if (isCurrent) {
            setStatus("error");
          }
        });
    }, DEBOUNCE_MS);
    return () => {
      isCurrent = false;
      clearTimeout(timer);
    };
  }, [isOpen, query]);

  async function choose(result: SearchResult): Promise<void> {
    const href = await destinationOf(audience, result.id);
    returnFocusRef.current = null;
    close();
    router.push(href);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>): void {
    if (event.key === "Escape") {
      event.preventDefault();
      close();
      return;
    }
    if (results.length === 0) {
      return;
    }
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((index) => (index + 1) % results.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => (index - 1 + results.length) % results.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const chosen = results[activeIndex];
      if (chosen !== undefined) {
        void choose(chosen);
      }
    }
  }

  if (!isOpen) {
    return null;
  }
  const optionId = (index: number): string => `${listboxId}-option-${index}`;
  const term = query.trim();
  const hint =
    term.length < MIN_QUERY_LENGTH
      ? "Digite ao menos 3 caracteres."
      : status === "loading"
        ? "Buscando..."
        : status === "error"
          ? "Não foi possível buscar pacientes."
          : results.length === 0
            ? "Nenhum paciente encontrado."
            : `${results.length} paciente(s). Use as setas e Enter.`;

  return (
    <ModalDialog
      labelledBy={TITLE_ID}
      onClose={close}
      dismissOnBackdrop
      className="max-w-xl self-start rounded-2xl border-neutral-200 p-4 sm:mt-[12vh]"
    >
      <div data-shortcuts-dialog="patient-search">
        <h2 id={TITLE_ID} className="mb-2 text-base font-bold text-neutral-900">
          Buscar paciente
        </h2>
        <input
          type="search"
          role="combobox"
          data-autofocus
          autoComplete="off"
          aria-label="Buscar paciente por nome, CPF, CNS ou telefone"
          aria-expanded={results.length > 0}
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={results.length > 0 ? optionId(activeIndex) : undefined}
          placeholder="Nome, CPF, CNS ou telefone"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={handleKeyDown}
          className="min-h-11 w-full rounded-lg border border-neutral-200 px-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600"
        />
        <p role="status" className="mt-2 text-xs text-neutral-900/70">
          {hint}
        </p>
        <ul
          id={listboxId}
          role="listbox"
          aria-label="Pacientes encontrados"
          className="mt-1 max-h-80 overflow-y-auto"
        >
          {results.map((result, index) => (
            <li
              key={result.id}
              id={optionId(index)}
              role="option"
              aria-selected={index === activeIndex}
              onMouseEnter={() => setActiveIndex(index)}
              onClick={() => void choose(result)}
              className={`flex cursor-pointer flex-wrap items-baseline justify-between gap-2 rounded-lg px-3 py-2 text-sm ${
                index === activeIndex ? "bg-primary-50 text-neutral-950" : "text-neutral-900"
              }`}
            >
              <span className="font-semibold">{displayName(result)}</span>
              <span className="text-xs tabular-nums text-neutral-900/70">
                {formatAgeLabel(result.birthDate)} · CPF {maskCpf(result.cpf)}
              </span>
            </li>
          ))}
        </ul>
      </div>
    </ModalDialog>
  );
}
