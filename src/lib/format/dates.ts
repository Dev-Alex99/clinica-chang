/*
 * pt-BR dates for the interface. Portuguese writes weekdays and months in lower case, so a date
 * is capitalized only when it opens a sentence (a heading, a line of its own): never with CSS
 * `capitalize`, which would also turn "de" into "De".
 */

/** The clinics are in Bahia; the interface shows their wall-clock date wherever it runs. */
const CLINIC_TIME_ZONE = "America/Bahia";

/** Where the formatted text goes: inside a sentence, or as its first word. */
export type DatePlacement = "inline" | "sentence-start";

const longDate = new Intl.DateTimeFormat("pt-BR", {
  weekday: "long",
  day: "numeric",
  month: "long",
  timeZone: CLINIC_TIME_ZONE,
});

const weekday = new Intl.DateTimeFormat("pt-BR", {
  weekday: "long",
  timeZone: CLINIC_TIME_ZONE,
});

function place(text: string, placement: DatePlacement): string {
  return placement === "sentence-start"
    ? text.charAt(0).toLocaleUpperCase("pt-BR") + text.slice(1)
    : text;
}

/** "sexta-feira, 11 de dezembro" (or "Sexta-feira, 11 de dezembro" at a sentence start). */
export function formatLongDatePtBr(date: Date, placement: DatePlacement = "inline"): string {
  return place(longDate.format(date), placement);
}

/** "sexta-feira" (or "Sexta-feira" at a sentence start). */
export function formatWeekdayPtBr(date: Date, placement: DatePlacement = "inline"): string {
  return place(weekday.format(date), placement);
}
