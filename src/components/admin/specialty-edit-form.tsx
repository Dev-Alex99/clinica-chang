"use client";

import { useState, type FormEvent } from "react";
import { extractApiErrorMessage } from "@/components/admin/admin-api-errors";
import { apiFetch } from "@/lib/client/api-fetch";
import {
  DEFAULT_MEDICAL_FORM_KEY,
  formKeyForPayloadSchemaKey,
} from "@/lib/clinical/specialty-form-key";
import { specialtyMutationResponseSchema } from "./specialty-dto";
import type { SpecialtyDto } from "./specialty-dto";
import { SpecialtyFormFields } from "./specialty-form-fields";
import type { SpecialtyRecordDomain } from "./specialty-form-fields";

const CONTROL_CLASS =
  "mt-1 block w-full rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5 text-xs text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent/60";

interface SpecialtyEditFormProps {
  readonly spec: SpecialtyDto;
  readonly onCancel: () => void;
  readonly onSaved: (updated: SpecialtyDto) => void;
}

/** Parses the "Retorno padrão (dias)" field: empty is no proposed return. */
function parseFollowUpDays(raw: string): number | null | "invalid" {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return null;
  }
  const days = Number.parseInt(trimmed, 10);
  return Number.isInteger(days) && String(days) === trimmed && days >= 1 && days <= 3650
    ? days
    : "invalid";
}

/** "Editar Especialidade": name, duration, record type, clinical form and default return. */
export function SpecialtyEditForm({ spec, onCancel, onSaved }: SpecialtyEditFormProps) {
  const [name, setName] = useState(spec.namePt);
  const [duration, setDuration] = useState(String(spec.defaultDurationMin));
  const [followUpDays, setFollowUpDays] = useState(
    spec.defaultFollowUpDays === null ? "" : String(spec.defaultFollowUpDays),
  );
  const [recordDomain, setRecordDomain] = useState<SpecialtyRecordDomain>(spec.recordDomain);
  const [formKey, setFormKey] = useState(
    formKeyForPayloadSchemaKey(spec.payloadSchemaKey) ?? DEFAULT_MEDICAL_FORM_KEY,
  );
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (isSaving) {
      return;
    }

    const trimmedName = name.trim();
    const durationNum = Number.parseInt(duration, 10);
    const followUp = parseFollowUpDays(followUpDays);

    if (trimmedName.length < 2) {
      setError("Informe o nome da especialidade (mínimo de 2 caracteres).");
      return;
    }
    if (!Number.isInteger(durationNum) || durationNum < 5 || durationNum > 240) {
      setError("A duração padrão deve estar entre 5 e 240 minutos.");
      return;
    }
    if (followUp === "invalid") {
      setError("O retorno padrão deve estar entre 1 e 3650 dias, ou ficar em branco.");
      return;
    }

    setIsSaving(true);
    setError(null);

    try {
      const response = await apiFetch(`/api/v1/admin/specialties/${encodeURIComponent(spec.id)}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: trimmedName,
          defaultDurationMinutes: durationNum,
          defaultFollowUpDays: followUp,
          recordDomain,
          formKey: recordDomain === "MEDICAL" ? formKey : undefined,
        }),
      });
      const json: unknown = await response.json();

      if (response.status === 409) {
        setError(
          extractApiErrorMessage(
            json,
            "Já existe uma especialidade cadastrada com este nome ou código.",
          ),
        );
        return;
      }
      if (!response.ok) {
        setError(extractApiErrorMessage(json, "Não foi possível atualizar a especialidade."));
        return;
      }

      onSaved(specialtyMutationResponseSchema.parse(json).data);
    } catch {
      setError("Erro de comunicação ao atualizar a especialidade.");
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <form
      aria-label="Editar Especialidade"
      onSubmit={(event) => {
        void handleSubmit(event);
      }}
      className="space-y-2 rounded-xl border border-primary-600 bg-neutral-50 p-3"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="text-xs font-bold text-neutral-900">Editar Especialidade</span>
      </div>

      {error !== null && (
        <div
          role="alert"
          className="rounded-lg border border-danger-200 bg-danger-50 px-2.5 py-1.5 text-xs font-medium text-danger-900"
        >
          {error}
        </div>
      )}

      <div>
        <label
          htmlFor={`editSpecialtyName-${spec.id}`}
          className="block text-[11px] font-semibold text-neutral-900"
        >
          Nome <span className="text-danger-600">*</span>
        </label>
        <input
          id={`editSpecialtyName-${spec.id}`}
          type="text"
          required
          minLength={2}
          maxLength={120}
          value={name}
          onChange={(e) => setName(e.target.value)}
          className={CONTROL_CLASS}
        />
      </div>

      <SpecialtyFormFields
        idPrefix={`editSpecialty-${spec.id}-`}
        duration={duration}
        onDurationChange={setDuration}
        recordDomain={recordDomain}
        onRecordDomainChange={setRecordDomain}
        formKey={formKey}
        onFormKeyChange={setFormKey}
      />

      <div>
        <label
          htmlFor={`editSpecialtyFollowUp-${spec.id}`}
          className="block text-[11px] font-semibold text-neutral-900"
        >
          Retorno padrão (dias)
        </label>
        <input
          id={`editSpecialtyFollowUp-${spec.id}`}
          type="number"
          min={1}
          max={3650}
          step={1}
          inputMode="numeric"
          placeholder="Sem retorno padrão"
          aria-describedby={`editSpecialtyFollowUpHint-${spec.id}`}
          value={followUpDays}
          onChange={(e) => setFollowUpDays(e.target.value)}
          className={CONTROL_CLASS}
        />
        <p
          id={`editSpecialtyFollowUpHint-${spec.id}`}
          className="mt-1 text-[11px] text-neutral-500"
        >
          Proposto ao finalizar o atendimento quando o médico não informa outro prazo.
        </p>
      </div>

      <div className="flex items-center justify-end gap-2 pt-0.5">
        <button
          type="button"
          disabled={isSaving}
          onClick={onCancel}
          className="inline-flex min-h-7 items-center rounded-lg border border-neutral-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-neutral-900 hover:bg-neutral-50 disabled:opacity-60"
        >
          Cancelar
        </button>
        <button
          type="submit"
          disabled={isSaving}
          className="inline-flex min-h-7 items-center rounded-lg bg-primary-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-primary-700 disabled:opacity-60"
        >
          {isSaving ? "Salvando..." : "Salvar"}
        </button>
      </div>
    </form>
  );
}
