"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { CheckIcon, UserPlusIcon } from "@/components/ui/icons";
import { apiFetch } from "@/lib/client/api-fetch";
import { QuickPatientForm } from "./agenda-panel-quick-patient";
import { patientSearchContact, patientSearchEmptyMessage } from "./patient-search-results";
import { getPatientDisplayName, patientsListResponseSchema } from "./types";
import type { PatientListItemDto } from "./types";

export interface PickedPatient {
  readonly id: string;
  readonly label: string;
}

interface PatientPickerProps {
  readonly picked: PickedPatient | null;
  readonly onPick: (patient: PickedPatient) => void;
}

/** Search a patient by name, nome social, CPF or phone, or register one in a few fields. */
export function PatientPicker({ picked, onPick }: PatientPickerProps) {
  const [term, setTerm] = useState("");
  const [results, setResults] = useState<readonly PatientListItemDto[]>([]);
  const [searching, setSearching] = useState(false);
  const [registering, setRegistering] = useState(false);

  useEffect(() => {
    if (registering) return;
    let stale = false;
    const timer = setTimeout(() => {
      void (async () => {
        setSearching(true);
        try {
          const params = new URLSearchParams({ limit: "10" });
          if (term.trim().length > 0) params.set("q", term.trim());
          const response = await apiFetch(`/api/v1/patients?${params.toString()}`, {
            credentials: "same-origin",
            cache: "no-store",
          });
          if (!response.ok) return;
          const parsed = patientsListResponseSchema.safeParse(await response.json());
          if (parsed.success && !stale) setResults(parsed.data.data);
        } catch {
          // Keep the previous results on a transient network error.
        } finally {
          if (!stale) setSearching(false);
        }
      })();
    }, 200);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [term, registering]);

  if (registering) {
    return (
      <QuickPatientForm
        onCancel={() => setRegistering(false)}
        onCreated={(patient) => {
          setRegistering(false);
          setTerm(patient.label);
          onPick(patient);
        }}
      />
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <Field label="Paciente" hint="Nome, nome social, CPF ou telefone">
        {(control) => (
          <input
            {...control}
            data-autofocus
            type="search"
            autoComplete="off"
            value={term}
            onChange={(event) => setTerm(event.target.value)}
          />
        )}
      </Field>
      {picked === null ? null : (
        <p role="status" className="text-sm font-medium text-primary-700">
          Paciente selecionado: {picked.label}
        </p>
      )}
      <div
        aria-label="Pacientes encontrados"
        aria-busy={searching}
        role="group"
        className="max-h-40 overflow-y-auto rounded-md border border-neutral-200"
      >
        {results.length === 0 ? (
          <p className="px-3 py-2 text-sm text-neutral-600">
            {searching ? "Buscando…" : patientSearchEmptyMessage(term)}
          </p>
        ) : (
          <ul className="divide-y divide-neutral-200">
            {results.map((patient) => {
              const label = getPatientDisplayName(patient);
              const isPicked = picked?.id === patient.id;
              return (
                <li key={patient.id}>
                  <button
                    type="button"
                    aria-pressed={isPicked}
                    onClick={() => onPick({ id: patient.id, label })}
                    className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm text-neutral-800 hover:bg-neutral-50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-600 aria-pressed:bg-primary-50 aria-pressed:font-medium pointer-coarse:min-h-11"
                  >
                    <span className="inline-flex w-4 shrink-0 text-primary-700">
                      {isPicked ? <CheckIcon /> : null}
                    </span>
                    <span className="min-w-0 flex-1 truncate">{label}</span>
                    <span className="shrink-0 text-xs tabular-nums text-neutral-600">
                      {patientSearchContact(patient)}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <div>
        <Button
          size="sm"
          variant="ghost"
          icon={<UserPlusIcon />}
          onClick={() => setRegistering(true)}
        >
          Cadastrar paciente rápido
        </Button>
      </div>
    </div>
  );
}
