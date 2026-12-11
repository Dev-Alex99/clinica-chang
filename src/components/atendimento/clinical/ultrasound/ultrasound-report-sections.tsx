"use client";

import { useId } from "react";
import type { ClassificationAnswers } from "@/lib/clinical/ultrasound/classification";
import type {
  UltrasoundExamDefinition,
  UltrasoundGroup,
  UltrasoundRegion,
} from "@/lib/clinical/ultrasound/exam-definition";
import {
  classificationProposal,
  classificationValue,
  itemsOf,
} from "@/lib/clinical/ultrasound/report-evaluation";
import type { UltrasoundReportValues } from "@/lib/clinical/ultrasound/report-payload";
import { appendDictatedText } from "../text-append";
import { VoiceDictationButton } from "../voice-dictation-button";
import { ClassificationField } from "./ultrasound-classification";
import { CodedFieldGrid } from "./ultrasound-coded-fields";
import { ComputedValues, MeasurementGrid, USG_INPUT_CLASS } from "./ultrasound-fields";

const PHRASE_BUTTON_CLASS =
  "rounded-lg border border-primary-300 bg-white px-2.5 py-1 text-left text-[11px] font-semibold text-primary-700 transition-colors hover:bg-primary-600 hover:text-white disabled:opacity-50";

/** What a section changes; the form turns each call into new report values. */
export interface ReportSectionHandlers {
  readonly onRegionText: (regionId: string, text: string) => void;
  readonly onPhrase: (regionId: string, phrase: string) => void;
  readonly onMeasurement: (
    measurementId: string,
    item: number | null,
    value: number | null,
  ) => void;
  readonly onCodedValue: (fieldId: string, item: number | null, code: string | null) => void;
  readonly onAnswers: (
    classificationId: string,
    item: number | null,
    answers: ClassificationAnswers,
  ) => void;
  readonly onCategory: (
    classificationId: string,
    item: number | null,
    category: string | null,
  ) => void;
  readonly onAddItem: (groupId: string) => void;
  readonly onRemoveItem: (groupId: string, item: number) => void;
}

interface SectionProps {
  readonly definition: UltrasoundExamDefinition;
  readonly values: UltrasoundReportValues;
  readonly disabled: boolean;
  readonly handlers: ReportSectionHandlers;
}

/** One region: its free text, the normal and alternative phrases with one click, and its measurements. */
export function RegionSection({
  region,
  definition,
  values,
  disabled,
  handlers,
}: SectionProps & { readonly region: UltrasoundRegion }) {
  const textId = useId();
  const text = values.findingsByRegion[region.id] ?? "";
  const measurements = definition.measurements.filter(
    (measurement) => measurement.regionId === region.id && measurement.groupId === null,
  );
  return (
    <fieldset className="space-y-2 rounded-xl border border-neutral-200 bg-neutral-50/60 p-3">
      <legend className="px-1 text-xs font-bold uppercase tracking-wide text-primary-700">
        {region.labelPt}
      </legend>
      {!disabled && (
        <div
          className="flex flex-wrap gap-1.5"
          role="group"
          aria-label={`Frases para ${region.labelPt}`}
        >
          {[region.normalPhrasePt, ...region.alternativePhrasesPt].map((phrase, index) => (
            <button
              key={phrase}
              type="button"
              title={phrase}
              onClick={() => {
                handlers.onPhrase(region.id, phrase);
              }}
              className={PHRASE_BUTTON_CLASS}
            >
              {index === 0 ? `Normal: ${phrase}` : phrase}
            </button>
          ))}
        </div>
      )}
      <div className="flex flex-col gap-1">
        <label htmlFor={textId} className="text-xs font-semibold text-neutral-900">
          {`Achados — ${region.labelPt}`}
        </label>
        <textarea
          id={textId}
          rows={2}
          disabled={disabled}
          value={text}
          onChange={(event) => {
            handlers.onRegionText(region.id, event.target.value);
          }}
          className={USG_INPUT_CLASS}
        />
        {!disabled && (
          <div className="flex justify-end">
            <VoiceDictationButton
              ariaLabel={`Ditar achados da região ${region.labelPt}`}
              onTranscript={(chunk) => {
                handlers.onRegionText(region.id, appendDictatedText(text, chunk));
              }}
            />
          </div>
        )}
      </div>
      <MeasurementGrid
        measurements={measurements}
        values={values}
        item={null}
        disabled={disabled}
        onChange={(measurementId, value) => {
          handlers.onMeasurement(measurementId, null, value);
        }}
      />
      <CodedFieldGrid
        fields={(definition.codedFields ?? []).filter(
          (field) => field.regionId === region.id && field.groupId === null,
        )}
        values={values}
        item={null}
        disabled={disabled}
        onChange={(fieldId, code) => {
          handlers.onCodedValue(fieldId, null, code);
        }}
      />
    </fieldset>
  );
}

/** A repeatable group (nodules, fetuses): each item with its measurements, computed values and classifications. */
export function GroupSection({
  group,
  definition,
  values,
  disabled,
  handlers,
}: SectionProps & { readonly group: UltrasoundGroup }) {
  const items = itemsOf(values, group.id);
  const measurements = definition.measurements.filter(
    (measurement) => measurement.groupId === group.id,
  );
  const codedFields = (definition.codedFields ?? []).filter((field) => field.groupId === group.id);
  const classifications = definition.classifications.filter(
    (classification) => classification.groupId === group.id,
  );
  return (
    <section className="space-y-2" aria-label={`${group.itemLabelPt} — itens`}>
      {items.map((item) => {
        const itemLabel = `${group.itemLabelPt} ${String(item)}`;
        return (
          <fieldset
            key={itemLabel}
            className="space-y-2 rounded-xl border border-neutral-200 bg-white p-3"
          >
            <legend className="px-1 text-xs font-bold text-neutral-900">{itemLabel}</legend>
            <MeasurementGrid
              measurements={measurements}
              values={values}
              item={item}
              disabled={disabled}
              onChange={(measurementId, value) => {
                handlers.onMeasurement(measurementId, item, value);
              }}
            />
            <CodedFieldGrid
              fields={codedFields}
              values={values}
              item={item}
              disabled={disabled}
              onChange={(fieldId, code) => {
                handlers.onCodedValue(fieldId, item, code);
              }}
            />
            <ComputedValues
              definition={definition}
              values={values}
              groupId={group.id}
              item={item}
            />
            {classifications.map((classification) => (
              <ClassificationField
                key={classification.id}
                classification={classification}
                itemLabel={itemLabel}
                entry={classificationValue(values, classification.id, item)}
                proposal={classificationProposal(definition, values, classification, item)}
                disabled={disabled}
                onAnswers={(answers) => {
                  handlers.onAnswers(classification.id, item, answers);
                }}
                onCategory={(category) => {
                  handlers.onCategory(classification.id, item, category);
                }}
              />
            ))}
            {!disabled && item !== null && (
              <button
                type="button"
                onClick={() => {
                  handlers.onRemoveItem(group.id, item);
                }}
                className="rounded-md border border-danger-200 bg-white px-2 py-1 text-xs font-semibold text-danger-700 hover:bg-danger-50"
              >
                {`Remover ${itemLabel}`}
              </button>
            )}
          </fieldset>
        );
      })}
      {!disabled && items.length < group.maxItems && (
        <button
          type="button"
          onClick={() => {
            handlers.onAddItem(group.id);
          }}
          className="rounded-lg border border-dashed border-primary-300 bg-white px-3 py-1.5 text-xs font-semibold text-primary-700 hover:bg-primary-50"
        >
          {`+ Adicionar ${group.itemLabelPt}`}
        </button>
      )}
    </section>
  );
}
