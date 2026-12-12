"use client";

import { useId, useState } from "react";
import { CheckCircleIcon } from "@/components/ui/icons";
import { codedFieldOption } from "@/lib/clinical/ultrasound/coded-field";
import type {
  UltrasoundExamDefinition,
  UltrasoundRegion,
} from "@/lib/clinical/ultrasound/exam-definition";
import type { UltrasoundReportValues } from "@/lib/clinical/ultrasound/report-payload";
import { RegionSection } from "./ultrasound-report-sections";
import type { ReportSectionHandlers, RegionStatus } from "./ultrasound-report-sections";

/**
 * "Normal" while the region's text is still its normal phrase and no coded answer of the region is
 * outside the normal options; anything else the doctor wrote makes it "described". Measurements
 * do not change it: a measured organ may well be normal.
 */
export function regionStatus(
  definition: UltrasoundExamDefinition,
  values: UltrasoundReportValues,
  region: UltrasoundRegion,
): RegionStatus {
  const text = (values.findingsByRegion[region.id] ?? "").trim();
  if (text !== region.normalPhrasePt.trim()) return "described";
  const abnormalAnswer = (values.codedValues ?? []).some((entry) => {
    const field = (definition.codedFields ?? []).find(
      (candidate) => candidate.id === entry.fieldId && candidate.regionId === region.id,
    );
    return field !== undefined && codedFieldOption(field, entry.code)?.normal !== true;
  });
  return abnormalAnswer ? "described" : "normal";
}

const STATUS_LABELS: Readonly<Record<RegionStatus, string>> = {
  normal: "normal",
  described: "descrito",
};

interface UltrasoundRegionsProps {
  readonly definition: UltrasoundExamDefinition;
  readonly values: UltrasoundReportValues;
  readonly disabled: boolean;
  readonly handlers: ReportSectionHandlers;
}

/**
 * The report's regions as folding sections with an index (spec 05, ticket 09): a region still at
 * its normal phrase starts folded and is listed in "Normais", so a long exam fits on a few
 * screens; a described one starts open. Folding only changes what is shown, never the report.
 * Which regions start open is decided when the exam type is first shown (the form keys this
 * component by exam), so a region does not fold under the doctor's hands while being written.
 */
export function UltrasoundRegions({
  definition,
  values,
  disabled,
  handlers,
}: UltrasoundRegionsProps) {
  const anchorPrefix = useId();
  const [open, setOpen] = useState<Readonly<Record<string, boolean>>>(() =>
    Object.fromEntries(
      definition.regions.map((region) => [
        region.id,
        regionStatus(definition, values, region) !== "normal",
      ]),
    ),
  );
  if (definition.regions.length === 0) return null;

  const statuses = definition.regions.map((region) => ({
    region,
    status: regionStatus(definition, values, region),
    anchorId: `${anchorPrefix}-region-${region.id}`,
  }));
  const normal = statuses.filter((entry) => entry.status === "normal");
  const allOpen = definition.regions.every((region) => open[region.id] === true);

  function setRegionOpen(regionId: string, isOpen: boolean): void {
    setOpen((current) =>
      current[regionId] === isOpen ? current : { ...current, [regionId]: isOpen },
    );
  }

  return (
    <div className="space-y-3">
      <div className="space-y-2 rounded-lg border border-neutral-200 bg-white p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-semibold text-neutral-900">Regiões do laudo</h4>
          <button
            type="button"
            onClick={() => {
              setOpen(
                Object.fromEntries(definition.regions.map((region) => [region.id, !allOpen])),
              );
            }}
            className="rounded-md px-2 py-1 text-sm font-medium text-primary-700 hover:bg-primary-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600"
          >
            {allOpen ? "Recolher todas" : "Abrir todas"}
          </button>
        </div>
        <nav aria-label="Regiões do laudo">
          <ol className="flex flex-wrap gap-1.5">
            {statuses.map(({ region, status, anchorId }) => (
              <li key={region.id}>
                <a
                  href={`#${anchorId}`}
                  onClick={() => {
                    setRegionOpen(region.id, true);
                  }}
                  className={`inline-block rounded-full border px-2.5 py-1 text-xs font-medium hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600 ${
                    status === "normal"
                      ? "border-neutral-200 bg-white text-neutral-700"
                      : "border-primary-200 bg-primary-50 text-primary-800"
                  }`}
                >
                  {/* One text node, so the visible text is the link's accessible name. */}
                  {`${region.labelPt} — ${STATUS_LABELS[status]}`}
                </a>
              </li>
            ))}
          </ol>
        </nav>
        {normal.length > 0 && (
          <p className="flex items-start gap-1.5 text-sm text-neutral-700">
            <span className="mt-0.5 text-success-text">
              <CheckCircleIcon size="sm" />
            </span>
            <span>{`Normais: ${normal.map((entry) => entry.region.labelPt).join(", ")}`}</span>
          </p>
        )}
      </div>

      {statuses.map(({ region, status, anchorId }) => (
        <RegionSection
          key={region.id}
          region={region}
          anchorId={anchorId}
          status={status}
          statusLabel={STATUS_LABELS[status]}
          open={open[region.id] === true}
          onOpenChange={(isOpen) => {
            setRegionOpen(region.id, isOpen);
          }}
          definition={definition}
          values={values}
          disabled={disabled}
          handlers={handlers}
        />
      ))}
    </div>
  );
}
