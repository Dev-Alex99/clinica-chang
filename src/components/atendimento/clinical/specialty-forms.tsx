"use client";

import { useId } from "react";
import type { ClinicaGeralPayload, SpecialtyPayload } from "@/lib/clinical/clinical-schemas";
import type { FormPatientContext } from "@/lib/clinical/forms/form-definition";
import { formDefinitionFor } from "@/lib/clinical/forms/form-registry";
import type { GrowthMeasurements } from "@/lib/clinical/pediatric-growth";
import { MEDICAL_FORM_KEY_LABELS } from "@/lib/clinical/specialty-form-key";
import { isFormEnginePayload, isVersionedPayload } from "@/lib/clinical/versioned-payload";
import { PediatricDoseCalculator } from "./clinical-calculators";
import { parseOptionalInt, VITAL_INPUT_CLASS } from "./vital-signs-section";
import { AlergologiaForm } from "./alergologia-form";
import { FormRenderer } from "./form-renderer";
import { fetchLatestWeightKg } from "./growth/latest-weight";
import { PediatricGrowthSummary } from "./growth/pediatric-growth-summary";
import { GynecologyScreeningNotice } from "./gynecology-screening-notice";
import { LegacyUltrasoundReport } from "./ultrasound/legacy-ultrasound-report";
import { UltrasoundReportForm } from "./ultrasound/ultrasound-report-form";

interface SpecialtyFormsProps {
  readonly patientId: string;
  readonly encounterId: string;
  readonly clinicalRecordId: string | null;
  readonly payload: SpecialtyPayload;
  /** Weight from the draft's vital signs, for the Clínica Geral dose calculator. */
  readonly weightKg?: number | null;
  /** The draft's weight, length/height and head circumference, for Pediatria's growth summary. */
  readonly growthMeasurements?: GrowthMeasurements;
  /** The patient the form's visibility rules read (age, sex); every field shows without it. */
  readonly patient?: FormPatientContext | undefined;
  /** The consultation date (`AAAA-MM-DD`, America/Bahia), for computed fields. */
  readonly referenceDate: string;
  readonly disabled: boolean;
  readonly onChange: (next: SpecialtyPayload) => void;
}

export function SpecialtyForms({
  patientId,
  encounterId,
  clinicalRecordId,
  payload,
  weightKg,
  growthMeasurements,
  patient,
  referenceDate,
  disabled,
  onChange,
}: SpecialtyFormsProps) {
  const definition = isFormEnginePayload(payload)
    ? formDefinitionFor(payload.specialty, payload.schemaVersion)
    : null;
  return (
    <section className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-2xs">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-neutral-100 pb-2.5">
        <div>
          <h3 className="text-sm font-bold text-neutral-900">Seção Clínica da Especialidade</h3>
          <p className="text-xs text-neutral-900/70">
            Campos estruturados específicos salvos junto ao prontuário eletrônico.
          </p>
        </div>

        {/* The form comes from the specialty's configuration in /admin; it is not chosen here. */}
        <span className="rounded-lg bg-primary-600 px-2.5 py-1 text-xs font-semibold text-white shadow-2xs">
          {`Formulário: ${MEDICAL_FORM_KEY_LABELS[payload.specialty]}`}
        </span>
      </div>

      {isFormEnginePayload(payload) && definition !== null && (
        <div className="space-y-3">
          {payload.specialty === "GINECOLOGIA_OBSTETRICIA" && patient !== undefined && (
            <GynecologyScreeningNotice
              values={payload.values}
              patient={patient}
              referenceDate={referenceDate}
            />
          )}
          {payload.specialty === "PEDIATRIA" && patient !== undefined && (
            <PediatricGrowthSummary
              patient={patient}
              measurements={
                growthMeasurements ?? {
                  weightKg: weightKg ?? null,
                  lengthHeightCm: null,
                  headCircumferenceCm: null,
                }
              }
              values={payload.values}
            />
          )}
          <FormRenderer
            definition={definition}
            values={payload.values}
            {...(patient === undefined ? {} : { patient })}
            referenceDate={referenceDate}
            disabled={disabled}
            onChange={(values) => onChange({ ...payload, values })}
          />
          {payload.specialty === "CLINICA_GERAL" && (
            <PediatricDoseCalculator initialWeightKg={weightKg ?? null} />
          )}
          {payload.specialty === "PEDIATRIA" && (
            <PediatricDoseCalculator
              initialWeightKg={weightKg ?? null}
              loadLatestWeightKg={() => fetchLatestWeightKg(patientId)}
            />
          )}
        </div>
      )}

      {payload.specialty === "CLINICA_GERAL" && !isVersionedPayload(payload) && (
        <ClinicaGeralForm
          payload={payload}
          weightKg={weightKg ?? null}
          disabled={disabled}
          onChange={onChange}
        />
      )}

      {payload.specialty === "ALERGOLOGIA" && (
        <AlergologiaForm payload={payload} disabled={disabled} onChange={onChange} />
      )}

      {payload.specialty === "ULTRASSONOGRAFIA" && !isVersionedPayload(payload) && (
        <LegacyUltrasoundReport
          encounterId={encounterId}
          payload={payload}
          disabled={disabled}
          onChange={onChange}
        />
      )}

      {payload.specialty === "ULTRASSONOGRAFIA" && isVersionedPayload(payload) && (
        <UltrasoundReportForm
          patientId={patientId}
          encounterId={encounterId}
          clinicalRecordId={clinicalRecordId}
          payload={payload}
          patientSex={patient?.sex}
          referenceDate={referenceDate}
          disabled={disabled}
          onChange={onChange}
        />
      )}
    </section>
  );
}

/** Clínica Geral v1, kept so drafts created before the form engine still open with their version. */
interface ClinicaGeralFormProps {
  readonly payload: ClinicaGeralPayload;
  /** The weight of the O section's vital signs, which seeds the dose calculator. */
  readonly weightKg: number | null;
  readonly disabled: boolean;
  readonly onChange: (next: SpecialtyPayload) => void;
}

function ClinicaGeralForm({ payload, weightKg, disabled, onChange }: ClinicaGeralFormProps) {
  const idPrefix = useId();
  const followUpId = `${idPrefix}-follow-up`;
  const physicalExamId = `${idPrefix}-physical-exam`;

  return (
    <div className="space-y-3">
      <div className="max-w-40">
        <label
          htmlFor={followUpId}
          className="mb-1 block text-[11px] font-semibold text-neutral-900"
        >
          Retorno (dias)
        </label>
        <input
          id={followUpId}
          type="number"
          min={0}
          max={3650}
          disabled={disabled}
          value={payload.followUpDays ?? ""}
          onChange={(event) => {
            onChange({ ...payload, followUpDays: parseOptionalInt(event.target.value) });
          }}
          placeholder="30"
          className={VITAL_INPUT_CLASS}
        />
      </div>

      <PediatricDoseCalculator initialWeightKg={weightKg} />

      <div>
        <label
          htmlFor={physicalExamId}
          className="mb-1 block text-xs font-semibold text-neutral-900"
        >
          Exame Físico Detalhado
        </label>
        <textarea
          id={physicalExamId}
          rows={3}
          disabled={disabled}
          value={payload.physicalExam ?? ""}
          onChange={(event) => {
            const val = event.target.value;
            onChange({
              ...payload,
              physicalExam: val.trim().length === 0 ? null : val,
            });
          }}
          placeholder="Descreva o exame físico geral e segmentar (ACV, AR, abdome, extremidades)..."
          className="w-full rounded-xl border border-neutral-200 px-3 py-2 text-sm text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent disabled:bg-neutral-50"
        />
      </div>
    </div>
  );
}
