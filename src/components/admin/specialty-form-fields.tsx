"use client";

import {
  formKeyForPayloadSchemaKey,
  MEDICAL_FORM_KEY_LABELS,
  MEDICAL_FORM_KEYS,
  medicalFormKeySchema,
} from "@/lib/clinical/specialty-form-key";
import type { MedicalFormKey } from "@/lib/clinical/specialty-form-key";
import { Field } from "@/components/ui/field";

export type SpecialtyRecordDomain = "MEDICAL" | "PSYCHOLOGY";

/** " · Formulário: …" for a medical specialty's list row; empty for psychology. */
export function formatSpecialtyForm(spec: { readonly payloadSchemaKey: string }): string {
  const formKey = formKeyForPayloadSchemaKey(spec.payloadSchemaKey);
  return formKey === null ? "" : ` · Formulário: ${MEDICAL_FORM_KEY_LABELS[formKey]}`;
}

interface SpecialtyFormFieldsProps {
  readonly duration: string;
  readonly onDurationChange: (next: string) => void;
  readonly recordDomain: SpecialtyRecordDomain;
  readonly onRecordDomainChange: (next: SpecialtyRecordDomain) => void;
  readonly formKey: MedicalFormKey;
  readonly onFormKeyChange: (next: MedicalFormKey) => void;
}

/**
 * Duration, record type and — for medical specialties — the "Formulário clínico" the encounter
 * workspace opens. Psychology always uses the isolated psychology record, so it asks no form.
 * Control names are the API's fields, so a 422 marks the right one.
 */
export function SpecialtyFormFields({
  duration,
  onDurationChange,
  recordDomain,
  onRecordDomainChange,
  formKey,
  onFormKeyChange,
}: SpecialtyFormFieldsProps) {
  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <Field label="Duração padrão (min)" name="defaultDurationMinutes" required>
        {(control) => (
          <input
            {...control}
            type="number"
            min={5}
            max={240}
            step={5}
            value={duration}
            onChange={(e) => onDurationChange(e.target.value)}
            className={`${control.className} tabular-nums`}
          />
        )}
      </Field>

      <Field label="Tipo de prontuário" name="recordDomain" required>
        {(control) => (
          <select
            {...control}
            value={recordDomain}
            onChange={(e) => {
              const value = e.target.value;
              if (value === "MEDICAL" || value === "PSYCHOLOGY") {
                onRecordDomainChange(value);
              }
            }}
          >
            <option value="MEDICAL">Médico (CRM)</option>
            <option value="PSYCHOLOGY">Psicológico (CRP)</option>
          </select>
        )}
      </Field>

      {recordDomain === "MEDICAL" && (
        <div className="sm:col-span-2">
          <Field label="Formulário clínico" name="formKey" required>
            {(control) => (
              <select
                {...control}
                value={formKey}
                onChange={(e) => {
                  const parsed = medicalFormKeySchema.safeParse(e.target.value);
                  if (parsed.success) {
                    onFormKeyChange(parsed.data);
                  }
                }}
              >
                {MEDICAL_FORM_KEYS.map((key) => (
                  <option key={key} value={key}>
                    {MEDICAL_FORM_KEY_LABELS[key]}
                  </option>
                ))}
              </select>
            )}
          </Field>
        </div>
      )}
    </div>
  );
}
