"use client";

import {
  formKeyForPayloadSchemaKey,
  MEDICAL_FORM_KEY_LABELS,
  MEDICAL_FORM_KEYS,
  medicalFormKeySchema,
} from "@/lib/clinical/specialty-form-key";
import type { MedicalFormKey } from "@/lib/clinical/specialty-form-key";

export type SpecialtyRecordDomain = "MEDICAL" | "PSYCHOLOGY";

/** " · Formulário: …" for a medical specialty's list row; empty for psychology. */
export function formatSpecialtyForm(spec: { readonly payloadSchemaKey: string }): string {
  const formKey = formKeyForPayloadSchemaKey(spec.payloadSchemaKey);
  return formKey === null ? "" : ` · Formulário: ${MEDICAL_FORM_KEY_LABELS[formKey]}`;
}

const LABEL_CLASS = "block text-[11px] font-semibold text-neutral-900";
const CONTROL_CLASS =
  "mt-1 block w-full rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5 text-xs text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent/60";

interface SpecialtyFormFieldsProps {
  /** Prefix that keeps the control ids unique between the create form and each edit form. */
  readonly idPrefix: string;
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
 */
export function SpecialtyFormFields({
  idPrefix,
  duration,
  onDurationChange,
  recordDomain,
  onRecordDomainChange,
  formKey,
  onFormKeyChange,
}: SpecialtyFormFieldsProps) {
  return (
    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
      <div>
        <label htmlFor={`${idPrefix}Duration`} className={LABEL_CLASS}>
          Duração padrão (min) <span className="text-danger-600">*</span>
        </label>
        <input
          id={`${idPrefix}Duration`}
          type="number"
          required
          min={5}
          max={240}
          step={5}
          value={duration}
          onChange={(e) => onDurationChange(e.target.value)}
          className={`${CONTROL_CLASS} tabular-nums`}
        />
      </div>

      <div>
        <label htmlFor={`${idPrefix}Domain`} className={LABEL_CLASS}>
          Tipo de Prontuário <span className="text-danger-600">*</span>
        </label>
        <select
          id={`${idPrefix}Domain`}
          value={recordDomain}
          onChange={(e) => {
            const value = e.target.value;
            if (value === "MEDICAL" || value === "PSYCHOLOGY") {
              onRecordDomainChange(value);
            }
          }}
          className={CONTROL_CLASS}
        >
          <option value="MEDICAL">Médico (CRM)</option>
          <option value="PSYCHOLOGY">Psicológico (CRP)</option>
        </select>
      </div>

      {recordDomain === "MEDICAL" && (
        <div className="sm:col-span-2">
          <label htmlFor={`${idPrefix}FormKey`} className={LABEL_CLASS}>
            Formulário clínico <span className="text-danger-600">*</span>
          </label>
          <select
            id={`${idPrefix}FormKey`}
            value={formKey}
            onChange={(e) => {
              const parsed = medicalFormKeySchema.safeParse(e.target.value);
              if (parsed.success) {
                onFormKeyChange(parsed.data);
              }
            }}
            className={CONTROL_CLASS}
          >
            {MEDICAL_FORM_KEYS.map((key) => (
              <option key={key} value={key}>
                {MEDICAL_FORM_KEY_LABELS[key]}
              </option>
            ))}
          </select>
        </div>
      )}
    </div>
  );
}
