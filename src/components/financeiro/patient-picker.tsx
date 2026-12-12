"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { apiFetch } from "@/lib/client/api-fetch";
import {
  extractApiErrorMessage,
  formatCpf,
  patientSearchResponseSchema,
  readJson,
  resolvePatientName,
} from "./cashier-types";
import type { PatientSearchItem } from "./cashier-types";

export interface PatientPickerProps {
  readonly selected: PatientSearchItem | null;
  /** The form was submitted without a patient. */
  readonly missing: boolean;
  readonly onSelect: (patient: PatientSearchItem | null) => void;
}

const SEARCH_DELAY_MS = 220;

/** Finds the paying patient by name or CPF, and shows the one chosen. */
export function PatientPicker({ selected, missing, onSelect }: PatientPickerProps) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<readonly PatientSearchItem[]>([]);
  const [isSearching, setIsSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const refocusRef = useRef(false);

  useEffect(() => {
    if (selected === null && refocusRef.current) {
      refocusRef.current = false;
      inputRef.current?.focus();
    }
  }, [selected]);

  useEffect(() => {
    if (selected !== null) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setResults([]);
      setSearchError(null);
      setIsSearching(false);
      return;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setIsSearching(true);
      setSearchError(null);
      void (async () => {
        try {
          const response = await apiFetch(
            `/api/v1/patients?q=${encodeURIComponent(trimmed)}&limit=8`,
            {
              method: "GET",
              credentials: "same-origin",
              cache: "no-store",
              signal: controller.signal,
            },
          );
          const payload = await readJson(response);
          const parsed = patientSearchResponseSchema.safeParse(payload);
          if (!response.ok || !parsed.success) {
            setSearchError(extractApiErrorMessage(payload, "Não foi possível buscar pacientes."));
            setResults([]);
            return;
          }
          setResults(parsed.data.data);
        } catch (error: unknown) {
          if (error instanceof DOMException && error.name === "AbortError") return;
          setSearchError("Falha de conexão ao buscar pacientes.");
          setResults([]);
        } finally {
          if (!controller.signal.aborted) setIsSearching(false);
        }
      })();
    }, SEARCH_DELAY_MS);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, selected]);

  if (selected !== null) {
    return (
      <div className="flex flex-col gap-1">
        <p className="text-sm font-medium text-neutral-800">Paciente</p>
        <div className="flex items-center justify-between gap-3 rounded-md border border-primary-200 bg-primary-50 px-3 py-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold text-neutral-900">
              {resolvePatientName(selected)}
            </p>
            <p className="text-xs tabular-nums text-neutral-600">
              {formatCpf(selected.cpf) ?? "Sem CPF"} · {selected.phone}
            </p>
          </div>
          <Button
            size="sm"
            onClick={() => {
              refocusRef.current = true;
              setQuery("");
              setResults([]);
              onSelect(null);
            }}
            aria-label="Trocar paciente"
          >
            Trocar
          </Button>
        </div>
      </div>
    );
  }

  const trimmed = query.trim();
  return (
    <div className="flex flex-col gap-2">
      <Field
        label="Paciente"
        hint="Nome ou CPF (ao menos 2 caracteres)"
        error={missing ? "Selecione o paciente que está pagando." : undefined}
      >
        {(control) => (
          <input
            {...control}
            ref={inputRef}
            data-autofocus
            type="search"
            autoComplete="off"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
            }}
          />
        )}
      </Field>
      <div aria-live="polite" className="text-sm text-neutral-600 empty:hidden">
        {isSearching ? "Buscando pacientes..." : null}
        {!isSearching && searchError === null && trimmed.length >= 2 && results.length === 0
          ? `Nenhum paciente encontrado para "${trimmed}".`
          : null}
      </div>
      {searchError === null ? null : (
        <p role="alert" className="text-sm text-danger-text">
          {searchError}
        </p>
      )}
      {results.length > 0 ? (
        <ul
          aria-label="Pacientes encontrados"
          className="max-h-48 divide-y divide-neutral-200 overflow-y-auto rounded-md border border-neutral-200"
        >
          {results.map((patient) => (
            <li key={patient.id}>
              <button
                type="button"
                onClick={() => {
                  onSelect(patient);
                  setResults([]);
                }}
                className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-neutral-100 focus-visible:bg-neutral-100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-600 pointer-coarse:min-h-11"
              >
                <span className="truncate font-medium text-neutral-900">
                  {resolvePatientName(patient)}
                </span>
                <span className="shrink-0 text-xs tabular-nums text-neutral-600">
                  {formatCpf(patient.cpf) ?? patient.phone}
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
