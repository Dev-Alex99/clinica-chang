"use client";

import { useState } from "react";
import { extractApiErrorMessage } from "@/components/admin/admin-api-errors";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Form } from "@/components/ui/form";
import type { FormErrors } from "@/components/ui/form";
import { apiFetch } from "@/lib/client/api-fetch";
import { fieldErrorsFromApiError } from "@/lib/client/validation-details";
import {
  DEFAULT_MEDICAL_FORM_KEY,
  formKeyForPayloadSchemaKey,
} from "@/lib/clinical/specialty-form-key";
import { specialtyMutationResponseSchema } from "./specialty-dto";
import type { SpecialtyDto } from "./specialty-dto";
import { SpecialtyFormFields } from "./specialty-form-fields";
import type { SpecialtyRecordDomain } from "./specialty-form-fields";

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

/** "Editar especialidade": name, duration, record type, clinical form and default return. */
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
  const [fieldErrors, setFieldErrors] = useState<FormErrors>({});

  async function handleSubmit(): Promise<void> {
    if (isSaving) {
      return;
    }

    const trimmedName = name.trim();
    const durationNum = Number.parseInt(duration, 10);
    const followUp = parseFollowUpDays(followUpDays);

    const errors: Record<string, string> = {};
    if (trimmedName.length < 2) {
      errors.name = "Informe o nome da especialidade (mínimo de 2 caracteres).";
    }
    if (!Number.isInteger(durationNum) || durationNum < 5 || durationNum > 240) {
      errors.defaultDurationMinutes = "A duração padrão deve estar entre 5 e 240 minutos.";
    }
    if (followUp === "invalid") {
      errors.defaultFollowUpDays =
        "O retorno padrão deve estar entre 1 e 3650 dias, ou ficar em branco.";
    }
    setError(null);
    setFieldErrors(errors);
    if (followUp === "invalid" || Object.keys(errors).length > 0) {
      return;
    }

    setIsSaving(true);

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
        setFieldErrors(fieldErrorsFromApiError(json));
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
    <Form
      aria-label="Editar especialidade"
      errors={fieldErrors}
      error={error}
      onSubmit={handleSubmit}
      className="flex flex-col gap-4 rounded-lg border border-primary-600 bg-neutral-50 p-4"
    >
      <h3 className="text-sm font-semibold text-neutral-900">Editar {spec.namePt}</h3>

      <Field label="Nome" name="name" required>
        {(control) => (
          <input
            {...control}
            type="text"
            minLength={2}
            maxLength={120}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
        )}
      </Field>

      <SpecialtyFormFields
        duration={duration}
        onDurationChange={setDuration}
        recordDomain={recordDomain}
        onRecordDomainChange={setRecordDomain}
        formKey={formKey}
        onFormKeyChange={setFormKey}
      />

      <Field
        label="Retorno padrão (dias)"
        name="defaultFollowUpDays"
        hint="Proposto ao finalizar o atendimento quando o médico não informa outro prazo."
      >
        {(control) => (
          <input
            {...control}
            type="number"
            min={1}
            max={3650}
            step={1}
            inputMode="numeric"
            placeholder="Sem retorno padrão"
            value={followUpDays}
            onChange={(e) => setFollowUpDays(e.target.value)}
          />
        )}
      </Field>

      <div className="flex items-center justify-end gap-2">
        <Button size="sm" disabled={isSaving} onClick={onCancel}>
          Cancelar
        </Button>
        <Button type="submit" size="sm" variant="primary" loading={isSaving}>
          Salvar
        </Button>
      </div>
    </Form>
  );
}
