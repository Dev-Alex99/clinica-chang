import { formatDateInClinicTimezone } from "@/lib/appointments/appointment-schemas";
import type { ImmunotherapyCourseView } from "./immunotherapy-schemas";

/**
 * Warnings a course shows before its next application (clinical audit 2026-12-16, A11/A12). The
 * next date stays the last dose plus the interval; these only alert, never block. Source:
 * AAAAI/ACAAI, "Allergen Immunotherapy Practice Parameter Update" (2026), Tables 10 and 12
 * (https://college.acaai.org/wp-content/uploads/2026/08/2026-Allergen-Immunotherapy-Practice-Parameter-Update.pdf):
 * doses are modified after a systemic reaction and after an interval longer than scheduled. Pending clinical validation (Dra. Adalfa).
 */

const SYSTEMIC_REACTION_PT =
  "A última aplicação teve reação sistêmica: reavalie o tratamento e ajuste (reduza) a dose antes da próxima aplicação.";

function brazilianDate(isoDate: string): string {
  const [year, month, day] = isoDate.split("-");
  return `${day ?? ""}/${month ?? ""}/${year ?? ""}`;
}

/** The pt-BR warnings of `course` at `now`, oldest concern first; empty when there is none. */
export function immunotherapyCourseWarningsPt(
  course: Pick<ImmunotherapyCourseView, "status" | "nextDoseDate" | "doses">,
  now: Date,
): string[] {
  const warnings: string[] = [];
  const last = course.doses.at(-1);
  if (last?.reaction?.grade === "SYSTEMIC" || last?.lateReaction?.grade === "SYSTEMIC") {
    warnings.push(SYSTEMIC_REACTION_PT);
  }
  if (
    course.status === "ACTIVE" &&
    course.nextDoseDate !== null &&
    formatDateInClinicTimezone(now) > course.nextDoseDate
  ) {
    warnings.push(
      `Aplicação atrasada (prevista para ${brazilianDate(course.nextDoseDate)}): um intervalo maior que o previsto pode exigir redução da dose, conforme o protocolo do fabricante.`,
    );
  }
  return warnings;
}
