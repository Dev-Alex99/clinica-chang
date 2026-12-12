"use client";

import { useEffect, useId, useState } from "react";
import type { FormEvent } from "react";
import { ENCOUNTER_PRIORITIES } from "@/db/schema/enums";
import type { EncounterPriority } from "@/db/schema/enums";
import { apiFetch } from "@/lib/client/api-fetch";
import { calculateAgeYears } from "@/lib/patients/patient-schemas";
import { Button } from "@/components/ui/button";
import { DialogFrame } from "@/components/ui/dialog-frame";
import { Field } from "@/components/ui/field";
import { InlineAlert } from "@/components/ui/inline-alert";
import { patientSearchContact, patientSearchEmptyMessage } from "./patient-search-results";
import {
  getPatientDisplayName,
  parseApiError,
  patientsListResponseSchema,
  PRIORITY_LABELS,
} from "./types";
import type { ClinicCatalogDto, PatientListItemDto } from "./types";

/** Where the walk-in form starts: empty, or filled from a consulting room's referral. */
export interface WalkInPrefill {
  readonly patientId: string;
  readonly patientLabel: string;
  readonly professionalId: string;
  readonly specialtyId: string;
  readonly roomId: string;
  /** The referral this check-in resolves ("Encaminhar agora"), or `null`. */
  readonly referralId: string | null;
}

interface WalkInForm {
  readonly patientId: string;
  readonly professionalId: string;
  readonly specialtyId: string;
  readonly roomId: string;
  readonly priorityLevel: EncounterPriority;
}

export interface WalkInDialogProps {
  readonly catalog: ClinicCatalogDto;
  readonly prefill: WalkInPrefill;
  readonly onClose: () => void;
  /** The patient is in the queue; `message` says so for the page's banner. */
  readonly onCheckedIn: (message: string) => void;
}

function isPriority(value: string): value is EncounterPriority {
  return (ENCOUNTER_PRIORITIES as readonly string[]).includes(value);
}

/** The patient search of the walk-in form, debounced, the last 10 matches. */
function usePatientSearch(term: string): {
  readonly results: readonly PatientListItemDto[];
  readonly isSearching: boolean;
} {
  const [results, setResults] = useState<readonly PatientListItemDto[]>([]);
  const [isSearching, setIsSearching] = useState(false);

  useEffect(() => {
    let isStale = false;
    const timer = setTimeout(() => {
      void (async () => {
        setIsSearching(true);
        try {
          const params = new URLSearchParams({ limit: "10" });
          if (term.trim().length > 0) {
            params.set("q", term.trim());
          }
          const response = await apiFetch(`/api/v1/patients?${params.toString()}`, {
            credentials: "same-origin",
            cache: "no-store",
          });
          if (!response.ok) {
            return;
          }
          const rawBody: unknown = await response.json();
          const parsed = patientsListResponseSchema.safeParse(rawBody);
          if (parsed.success && !isStale) {
            setResults(parsed.data.data);
          }
        } catch {
          // Keep the current results on a transient error.
        } finally {
          if (!isStale) {
            setIsSearching(false);
          }
        }
      })();
    }, 220);
    return () => {
      isStale = true;
      clearTimeout(timer);
    };
  }, [term]);

  return { results, isSearching };
}

/**
 * "Check-in avulso": puts a patient straight into the waiting room without an appointment. A
 * patient of 60 or more gets the legal priority suggested.
 */
export function WalkInDialog({ catalog, prefill, onClose, onCheckedIn }: WalkInDialogProps) {
  const formId = useId();
  const [searchTerm, setSearchTerm] = useState(prefill.patientLabel);
  const [selectedLabel, setSelectedLabel] = useState(prefill.patientLabel);
  const [seniorSuggested, setSeniorSuggested] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [form, setForm] = useState<WalkInForm>({
    patientId: prefill.patientId,
    professionalId: prefill.professionalId,
    specialtyId: prefill.specialtyId,
    roomId: prefill.roomId,
    priorityLevel: "NORMAL",
  });
  const { results, isSearching } = usePatientSearch(searchTerm);

  const professional = catalog.professionals.find((prof) => prof.id === form.professionalId);
  const specialties =
    professional !== undefined && professional.specialtyIds.length > 0
      ? catalog.specialties.filter((spec) => professional.specialtyIds.includes(spec.id))
      : catalog.specialties;

  function selectPatient(patient: PatientListItemDto): void {
    const isSenior = calculateAgeYears(patient.birthDate) >= 60;
    setSelectedLabel(getPatientDisplayName(patient));
    setSeniorSuggested(isSenior);
    setForm((prev) => ({
      ...prev,
      patientId: patient.id,
      priorityLevel: isSenior ? "PRIORITY_LEGAL" : seniorSuggested ? "NORMAL" : prev.priorityLevel,
    }));
  }

  function changeProfessional(professionalId: string): void {
    const prof = catalog.professionals.find((item) => item.id === professionalId);
    setForm((prev) => ({
      ...prev,
      professionalId,
      specialtyId: prof?.specialtyIds[0] ?? prev.specialtyId,
      roomId: prof?.defaultRoomId ?? "",
    }));
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setError(null);
    if (form.patientId.length === 0) {
      setError("Selecione um paciente para realizar o check-in.");
      return;
    }
    if (form.professionalId.length === 0 || form.specialtyId.length === 0 || form.roomId === "") {
      setError("Selecione profissional, especialidade e consultório.");
      return;
    }

    setIsSubmitting(true);
    try {
      const response = await apiFetch("/api/v1/encounters", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(form),
      });
      let rawBody: unknown = null;
      try {
        rawBody = await response.json();
      } catch {
        rawBody = null;
      }
      if (!response.ok) {
        setError(parseApiError(rawBody, "Não foi possível realizar o check-in avulso.").message);
        return;
      }

      if (prefill.referralId !== null) {
        try {
          await apiFetch(`/api/v1/referrals/${prefill.referralId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            credentials: "same-origin",
            body: JSON.stringify({ status: "ENQUEUED" }),
          });
        } catch {
          // The encounter exists; reception can resolve the referral again from the strip.
        }
      }

      const priority = PRIORITY_LABELS[form.priorityLevel];
      onCheckedIn(
        prefill.referralId !== null
          ? `${selectedLabel || "Paciente"} encaminhado(a) para a fila (${priority}).`
          : `Check-in avulso realizado para ${selectedLabel || "o paciente"} (${priority}).`,
      );
    } catch {
      setError("Erro de conexão ao registrar check-in avulso.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <DialogFrame
      title="Check-in avulso"
      description="Coloque o paciente direto na sala de espera, sem agendamento."
      onClose={onClose}
      busy={isSubmitting}
      actions={
        <>
          <Button data-dialog-dismiss disabled={isSubmitting} onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={isSubmitting}>
            Confirmar check-in
          </Button>
        </>
      }
    >
      <form
        method="post"
        id={formId}
        onSubmit={(event) => {
          void submit(event);
        }}
        className="flex flex-col gap-4"
        noValidate
      >
        {error !== null && <InlineAlert tone="error">{error}</InlineAlert>}

        <div className="flex flex-col gap-2">
          <Field label="Paciente" hint="Nome, nome social, CPF ou telefone">
            {(control) => (
              <input
                {...control}
                data-autofocus
                type="search"
                autoComplete="off"
                value={searchTerm}
                onChange={(event) => setSearchTerm(event.target.value)}
              />
            )}
          </Field>
          {selectedLabel.length > 0 && (
            <p className="text-sm font-medium text-primary-700">Selecionado: {selectedLabel}</p>
          )}
          <div className="max-h-40 divide-y divide-neutral-200 overflow-y-auto rounded-md border border-neutral-200">
            {isSearching ? (
              <p className="px-3 py-2 text-sm text-neutral-600">Buscando pacientes...</p>
            ) : results.length === 0 ? (
              <p className="px-3 py-2 text-sm text-neutral-600">
                {patientSearchEmptyMessage(searchTerm)}
              </p>
            ) : (
              results.map((patient) => {
                const age = calculateAgeYears(patient.birthDate);
                const isSelected = form.patientId === patient.id;
                return (
                  <button
                    key={patient.id}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => selectPatient(patient)}
                    className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm text-neutral-800 hover:bg-neutral-100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent-600 aria-pressed:bg-primary-50 aria-pressed:font-semibold pointer-coarse:min-h-11"
                  >
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className="truncate">{getPatientDisplayName(patient)}</span>
                      {age >= 60 && (
                        <span className="inline-flex shrink-0 rounded-full border border-warning-border bg-warning-bg px-1.5 py-0.5 text-xs font-medium tabular-nums text-warning-text">
                          {age} anos
                        </span>
                      )}
                    </span>
                    <span className="shrink-0 text-xs tabular-nums text-neutral-600">
                      {patientSearchContact(patient)}
                    </span>
                  </button>
                );
              })
            )}
          </div>
        </div>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Profissional">
            {(control) => (
              <select
                {...control}
                value={form.professionalId}
                onChange={(event) => changeProfessional(event.target.value)}
              >
                {catalog.professionals.map((prof) => (
                  <option key={prof.id} value={prof.id}>
                    {prof.displayName}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Especialidade">
            {(control) => (
              <select
                {...control}
                value={form.specialtyId}
                onChange={(event) => {
                  const specialtyId = event.target.value;
                  setForm((prev) => ({ ...prev, specialtyId }));
                }}
              >
                {specialties.map((spec) => (
                  <option key={spec.id} value={spec.id}>
                    {spec.namePt}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field label="Consultório / sala">
            {(control) => (
              <select
                {...control}
                required
                value={form.roomId}
                onChange={(event) => {
                  const roomId = event.target.value;
                  setForm((prev) => ({ ...prev, roomId }));
                }}
              >
                <option value="" disabled>
                  Selecione o consultório
                </option>
                {catalog.rooms.map((room) => (
                  <option key={room.id} value={room.id}>
                    {room.namePt}
                  </option>
                ))}
              </select>
            )}
          </Field>
          <Field
            label="Prioridade"
            hint={
              seniorSuggested
                ? "Prioridade legal sugerida: paciente com 60 anos ou mais."
                : undefined
            }
          >
            {(control) => (
              <select
                {...control}
                value={form.priorityLevel}
                onChange={(event) => {
                  const next = event.target.value;
                  if (isPriority(next)) {
                    setSeniorSuggested(false);
                    setForm((prev) => ({ ...prev, priorityLevel: next }));
                  }
                }}
              >
                {ENCOUNTER_PRIORITIES.map((priority) => (
                  <option key={priority} value={priority}>
                    {PRIORITY_LABELS[priority]}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>
      </form>
    </DialogFrame>
  );
}
