import { CriticalBadge } from "@/components/ui/clinical-badges";
import type { PatientSummaryMedicalDto } from "./use-patient-summary";

interface CriticalResultsAlertProps {
  /** The summary's pending results; `null` while it loads or when it failed. */
  readonly pending: PatientSummaryMedicalDto["pendingResults"] | null;
}

/**
 * The exams with a critical value, in the sticky bar under the allergies (spec 05, D4): the
 * summary that lists them scrolls away, the alert does not. Nothing renders without one.
 */
export function CriticalResultsAlert({ pending }: CriticalResultsAlertProps) {
  const critical = pending?.recent.filter((exam) => exam.criticalValues) ?? [];
  if (critical.length === 0) {
    return null;
  }
  return (
    <section
      aria-label="Resultados com valor crítico"
      className="flex flex-wrap items-center gap-2 border-t border-danger-300 bg-danger-50 px-4 py-1.5 text-sm text-danger-950"
    >
      <CriticalBadge />
      <span className="font-semibold">{critical.map((exam) => exam.examName).join(", ")}</span>
      <span className="text-danger-900">— revise em Exames pendentes</span>
    </section>
  );
}
