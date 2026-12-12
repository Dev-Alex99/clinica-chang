"use client";

import { Field } from "@/components/ui/field";
import { DocumentIcon } from "@/components/ui/icons";
import type { ClinicaGeralPayload, SpecialtyPayload } from "@/lib/clinical/clinical-schemas";
import type { FormPatientContext } from "@/lib/clinical/forms/form-definition";
import { formDefinitionFor } from "@/lib/clinical/forms/form-registry";
import type { GrowthMeasurements } from "@/lib/clinical/pediatric-growth";
import { MEDICAL_FORM_KEY_LABELS } from "@/lib/clinical/specialty-form-key";
import { isFormEnginePayload, isVersionedPayload } from "@/lib/clinical/versioned-payload";
import { PediatricDoseCalculator } from "./clinical-calculators";
import { parseOptionalInt } from "./vital-signs-section";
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
  /** Under 18 on the consultation day: Clínica Geral then offers the pediatric dose calculator. */
  readonly patientIsMinor?: boolean;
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
  patientIsMinor = false,
  referenceDate,
  disabled,
  onChange,
}: SpecialtyFormsProps) {
  const definition = isFormEnginePayload(payload)
    ? formDefinitionFor(payload.specialty, payload.schemaVersion)
    : null;
  const offersGeneralDoseCalculator = payload.specialty === "CLINICA_GERAL" && patientIsMinor;
  return (
    <section className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-2xs">
      <div className="mb-3 flex flex-wrap items-start justify-between gap-2 border-b border-neutral-100 pb-2.5">
        <div>
          <h3 className="text-base font-semibold text-neutral-900">
            Seção clínica da especialidade
          </h3>
          <p className="text-sm text-neutral-600">
            Campos estruturados específicos salvos junto ao prontuário eletrônico.
          </p>
        </div>

        {/* The form comes from the specialty's configuration in /admin; it is not chosen here,
            so it reads as a neutral status (the StatusBadge neutral tone), never as a button. */}
        <span className="inline-flex items-center gap-1 rounded-full border border-neutral-200 bg-neutral-100 px-2 py-0.5 text-xs font-medium whitespace-nowrap text-neutral-700">
          <DocumentIcon size="sm" />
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
          {offersGeneralDoseCalculator && (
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
          offersDoseCalculator={offersGeneralDoseCalculator}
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
  readonly offersDoseCalculator: boolean;
  readonly disabled: boolean;
  readonly onChange: (next: SpecialtyPayload) => void;
}

function ClinicaGeralForm({
  payload,
  weightKg,
  offersDoseCalculator,
  disabled,
  onChange,
}: ClinicaGeralFormProps) {
  return (
    <div className="space-y-3">
      <div className="max-w-40">
        <Field label="Retorno (dias)">
          {(control) => (
            <input
              {...control}
              type="number"
              inputMode="numeric"
              min={0}
              max={3650}
              disabled={disabled}
              value={payload.followUpDays ?? ""}
              onChange={(event) => {
                onChange({ ...payload, followUpDays: parseOptionalInt(event.target.value) });
              }}
            />
          )}
        </Field>
      </div>

      {offersDoseCalculator && <PediatricDoseCalculator initialWeightKg={weightKg} />}

      <Field label="Exame Físico Detalhado">
        {(control) => (
          <textarea
            {...control}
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
          />
        )}
      </Field>
    </div>
  );
}
