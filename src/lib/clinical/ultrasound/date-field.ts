import { z } from "zod";

/**
 * Date fields of an ultrasound exam definition (spec 04, D8; ticket 14b): data of the patient or
 * of the exam typed in the report — the last menstrual period (DUM), the exam date — that a cited
 * date calculator reads (GA by the LMP, Naegele). Stored in the payload's `dates` as `YYYY-MM-DD`,
 * so the report reads the same on any later day. Never projected as observations.
 */

const idSchema = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/, "Identificador inválido.");

export const dateFieldSchema = z
  .object({
    id: idSchema,
    labelPt: z.string().trim().min(1).max(120),
    /** The renderer offers today's date for it (the exam date). */
    defaultsToToday: z.boolean(),
  })
  .strict();

export type UltrasoundDateField = z.infer<typeof dateFieldSchema>;

/** Whether `text` is a real Gregorian `YYYY-MM-DD` date. */
export function isIsoDate(text: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (match === null) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

/** `2026-07-01` → `01/07/2026`. */
export function datePtBr(isoDate: string): string {
  const [year, month, day] = isoDate.split("-");
  return `${day ?? ""}/${month ?? ""}/${year ?? ""}`;
}
