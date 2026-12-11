"use client";

import { useId, useState } from "react";
import { ConfirmDialog } from "@/components/shared/confirm-dialog";
import type { BiologicalSex } from "@/db/schema/enums";
import type { SpecialtyPayload, UltrassonografiaV2Payload } from "@/lib/clinical/clinical-schemas";
import {
  currentUltrasoundExamDefinitions,
  ultrasoundExamDefinition,
} from "@/lib/clinical/ultrasound/exam-catalog";
import type { UltrasoundExamDefinition } from "@/lib/clinical/ultrasound/exam-definition";
import {
  classificationProposal,
  classificationValue,
} from "@/lib/clinical/ultrasound/report-evaluation";
import {
  hasWrittenContent,
  withAddedItem,
  withAnswers,
  withCategory,
  withCodedValue,
  withDate,
  withExamType,
  withFollowedProposals,
  withMeasurement,
  withPersonalTemplate,
  withPhrase,
  withRegionText,
  withoutItem,
} from "@/lib/clinical/ultrasound/report-edits";
import type { PersonalUltrasoundTemplate } from "@/lib/clinical/ultrasound/report-edits";
import type { UltrasoundReportValues } from "@/lib/clinical/ultrasound/report-payload";
import { appendDictatedText } from "../text-append";
import { VoiceDictationButton } from "../voice-dictation-button";
import { UltrasoundAttachments } from "./ultrasound-attachments";
import { ClassificationField } from "./ultrasound-classification";
import { CodedFieldGrid } from "./ultrasound-coded-fields";
import { UltrasoundDateFields } from "./ultrasound-date-fields";
import { ComputedValues, MeasurementGrid, USG_INPUT_CLASS } from "./ultrasound-fields";
import { UltrasoundPersonalTemplates } from "./ultrasound-personal-templates";
import { UltrasoundReportImages } from "./ultrasound-report-images";
import { GroupSection, RegionSection } from "./ultrasound-report-sections";
import type { ReportSectionHandlers } from "./ultrasound-report-sections";

interface UltrasoundReportFormProps {
  readonly patientId: string;
  readonly encounterId: string;
  readonly clinicalRecordId: string | null;
  readonly payload: UltrassonografiaV2Payload;
  /** The patient's biological sex: the picker hides exam types restricted to another one. */
  readonly patientSex?: BiologicalSex | undefined;
  /** The consultation date (`AAAA-MM-DD`), offered for the exam's date fields that default to today. */
  readonly referenceDate: string;
  readonly disabled: boolean;
  readonly onChange: (next: SpecialtyPayload) => void;
}

type PendingReplacement =
  | { readonly kind: "exam"; readonly definition: UltrasoundExamDefinition }
  | {
      readonly kind: "template";
      readonly template: PersonalUltrasoundTemplate;
      readonly title: string;
    };

const SEX_LABELS = { FEMALE: "sexo feminino", MALE: "sexo masculino" } as const;

function examOptionLabel(definition: UltrasoundExamDefinition): string {
  return definition.applicableSex === null
    ? definition.namePt
    : `${definition.namePt} (somente ${SEX_LABELS[definition.applicableSex]})`;
}

/**
 * The exam types the picker offers: the current version of each one that applies to the patient
 * (the server refuses the others), plus the report's own exam so it stays selected.
 */
function examOptions(
  exam: UltrasoundExamDefinition,
  patientSex: BiologicalSex | undefined,
): readonly UltrasoundExamDefinition[] {
  const available = currentUltrasoundExamDefinitions().filter(
    (candidate) =>
      candidate.applicableSex === null ||
      patientSex === undefined ||
      candidate.applicableSex === patientSex,
  );
  return available.some(
    (candidate) => candidate.key === exam.key && candidate.version === exam.version,
  )
    ? available
    : [exam, ...available];
}

/**
 * The generic ultrasound report (spec 04, D8): whatever exam definition the report names, it
 * renders the regions with their phrases, the measurements with units, the computed values, the
 * repeatable items and the classifications. It knows no exam type.
 */
export function UltrasoundReportForm({
  patientId,
  encounterId,
  clinicalRecordId,
  payload,
  patientSex,
  referenceDate,
  disabled,
  onChange,
}: UltrasoundReportFormProps) {
  const examSelectId = useId();
  const indicationId = useId();
  const equipmentId = useId();
  const impressionId = useId();
  const [pending, setPending] = useState<PendingReplacement | null>(null);
  const { values } = payload;
  const definition = ultrasoundExamDefinition(values.examTemplateKey, values.examTemplateVersion);

  if (definition === undefined) {
    return (
      <p
        role="alert"
        className="rounded-lg border border-danger-300 bg-danger-50 px-3 py-2 text-xs text-danger-800"
      >
        Tipo de exame desconhecido neste sistema. O laudo não pode ser exibido.
      </p>
    );
  }
  const exam = definition;

  function change(next: UltrasoundReportValues): void {
    onChange({ ...payload, values: next });
  }

  const handlers: ReportSectionHandlers = {
    onRegionText: (regionId, text) => {
      change(withRegionText(values, regionId, text));
    },
    onPhrase: (regionId, phrase) => {
      change(withPhrase(exam, values, regionId, phrase));
    },
    onMeasurement: (measurementId, item, value) => {
      change(
        withFollowedProposals(exam, values, withMeasurement(values, measurementId, item, value)),
      );
    },
    onCodedValue: (fieldId, item, code) => {
      change(withFollowedProposals(exam, values, withCodedValue(values, fieldId, item, code)));
    },
    onAnswers: (classificationId, item, answers) => {
      change(withAnswers(exam, values, classificationId, item, answers));
    },
    onCategory: (classificationId, item, category) => {
      change(withCategory(values, classificationId, item, category));
    },
    onAddItem: (groupId) => {
      change(withAddedItem(values, groupId));
    },
    onRemoveItem: (groupId, item) => {
      change(withoutItem(exam, values, groupId, item));
    },
  };

  function apply(replacement: PendingReplacement): void {
    change(
      replacement.kind === "exam"
        ? withExamType(values, replacement.definition)
        : withPersonalTemplate(exam, values, replacement.template),
    );
  }

  function request(replacement: PendingReplacement): void {
    if (hasWrittenContent(exam, values)) {
      setPending(replacement);
    } else {
      apply(replacement);
    }
  }

  const options = examOptions(exam, patientSex);
  const generalMeasurements = exam.measurements.filter(
    (measurement) => measurement.regionId === null && measurement.groupId === null,
  );
  const generalClassifications = exam.classifications.filter(
    (classification) => classification.groupId === null,
  );

  return (
    <div className="space-y-4">
      {!disabled && (
        <UltrasoundPersonalTemplates
          definition={exam}
          values={values}
          onApply={(template, title) => {
            request({ kind: "template", template, title });
          }}
        />
      )}
      {pending !== null && (
        <ConfirmDialog
          title="Substituir o laudo atual?"
          message={
            pending.kind === "exam"
              ? `Os achados, medidas e classificações já escritos serão trocados pelo exame "${pending.definition.namePt}".`
              : `Os achados por região e a impressão serão trocados pelo modelo "${pending.title}".`
          }
          confirmLabel="Substituir"
          onConfirm={() => {
            apply(pending);
            setPending(null);
          }}
          onCancel={() => {
            setPending(null);
          }}
        />
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <label htmlFor={examSelectId} className="text-xs font-semibold text-neutral-900">
            Tipo de exame
          </label>
          <select
            id={examSelectId}
            disabled={disabled}
            value={`${exam.key}@${String(exam.version)}`}
            onChange={(event) => {
              const next = options.find(
                (candidate) =>
                  `${candidate.key}@${String(candidate.version)}` === event.target.value,
              );
              if (next !== undefined) request({ kind: "exam", definition: next });
            }}
            className={USG_INPUT_CLASS}
          >
            {options.map((candidate) => (
              <option
                key={`${candidate.key}@${String(candidate.version)}`}
                value={`${candidate.key}@${String(candidate.version)}`}
              >
                {examOptionLabel(candidate)}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-col gap-1">
          <label htmlFor={equipmentId} className="text-xs font-semibold text-neutral-900">
            Equipamento / transdutor
          </label>
          <input
            id={equipmentId}
            type="text"
            disabled={disabled}
            value={values.equipment ?? ""}
            maxLength={200}
            onChange={(event) => {
              change({
                ...values,
                equipment: event.target.value.trim().length === 0 ? null : event.target.value,
              });
            }}
            className={USG_INPUT_CLASS}
          />
        </div>
        <div className="flex flex-col gap-1 sm:col-span-2">
          <label htmlFor={indicationId} className="text-xs font-semibold text-neutral-900">
            Indicação clínica
          </label>
          <input
            id={indicationId}
            type="text"
            disabled={disabled}
            value={values.clinicalIndication ?? ""}
            maxLength={2000}
            onChange={(event) => {
              change({
                ...values,
                clinicalIndication:
                  event.target.value.trim().length === 0 ? null : event.target.value,
              });
            }}
            className={USG_INPUT_CLASS}
          />
        </div>
      </div>

      <UltrasoundDateFields
        fields={exam.dateFields ?? []}
        dates={values.dates ?? {}}
        referenceDate={referenceDate}
        disabled={disabled}
        onChange={(fieldId, date) => {
          change(withDate(values, fieldId, date));
        }}
      />

      {exam.regions.map((region) => (
        <RegionSection
          key={region.id}
          region={region}
          definition={exam}
          values={values}
          disabled={disabled}
          handlers={handlers}
        />
      ))}

      <MeasurementGrid
        measurements={generalMeasurements}
        values={values}
        item={null}
        disabled={disabled}
        onChange={(measurementId, value) => {
          handlers.onMeasurement(measurementId, null, value);
        }}
      />
      <CodedFieldGrid
        fields={(exam.codedFields ?? []).filter(
          (field) => field.regionId === null && field.groupId === null,
        )}
        values={values}
        item={null}
        disabled={disabled}
        onChange={(fieldId, code) => {
          handlers.onCodedValue(fieldId, null, code);
        }}
      />
      <ComputedValues definition={exam} values={values} groupId={null} item={null} />

      {exam.groups.map((group) => (
        <GroupSection
          key={group.id}
          group={group}
          definition={exam}
          values={values}
          disabled={disabled}
          handlers={handlers}
        />
      ))}

      {generalClassifications.map((classification) => (
        <ClassificationField
          key={classification.id}
          classification={classification}
          itemLabel={null}
          entry={classificationValue(values, classification.id, null)}
          proposal={classificationProposal(exam, values, classification, null)}
          disabled={disabled}
          onAnswers={(answers) => {
            handlers.onAnswers(classification.id, null, answers);
          }}
          onCategory={(category) => {
            handlers.onCategory(classification.id, null, category);
          }}
        />
      ))}

      <div className="flex flex-col gap-1">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor={impressionId} className="text-xs font-semibold text-neutral-900">
            Impressão diagnóstica
          </label>
          {!disabled && (
            <VoiceDictationButton
              ariaLabel="Ditar impressão diagnóstica"
              onTranscript={(chunk) => {
                change({ ...values, impression: appendDictatedText(values.impression, chunk) });
              }}
            />
          )}
        </div>
        <textarea
          id={impressionId}
          rows={3}
          disabled={disabled}
          value={values.impression ?? ""}
          onChange={(event) => {
            change({
              ...values,
              impression: event.target.value.trim().length === 0 ? null : event.target.value,
            });
          }}
          className={USG_INPUT_CLASS}
        />
      </div>

      <UltrasoundReportImages clinicalRecordId={clinicalRecordId} disabled={disabled} />
      <UltrasoundAttachments
        patientId={patientId}
        encounterId={encounterId}
        clinicalRecordId={clinicalRecordId}
      />
    </div>
  );
}
