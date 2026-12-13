/*
 * The text behind `DateField` and `TimeField`: what the user types (dd/mm/aaaa, HH:mm in 24 h)
 * and the ISO value the app stores (`YYYY-MM-DD`, `HH:mm`), with the pt-BR message for a text
 * that is not one yet. Pure string arithmetic: no `Date`, so no time zone can shift a day.
 */

export interface MaskOptions {
  /** Whether a separator after a one-digit day or month pads it ("5/10" → "05/10"). */
  readonly pad: boolean;
}

/** How one kind of masked field reads, writes and checks its text. */
export interface MaskedTextSpec {
  readonly placeholder: string;
  /** The text shown for a stored value ("" when the value is empty or not ISO). */
  readonly display: (value: string) => string;
  /**
   * The masked text for whatever the user typed or pasted. `pad: false` (while the user deletes)
   * reads only the digits, so a separator left behind never brings a removed digit back.
   */
  readonly mask: (raw: string, options?: MaskOptions) => string;
  /** The stored value the text stands for, or "" while it is empty, partial or invalid. */
  readonly parse: (text: string) => string;
  /** The pt-BR problem with a non-empty text, or undefined when it is a valid value in range. */
  readonly problem: (
    text: string,
    min: string | undefined,
    max: string | undefined,
  ) => string | undefined;
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const ISO_TIME = /^(\d{2}):(\d{2})$/;

function digitsOf(raw: string, max: number): string {
  return raw.replace(/\D/g, "").slice(0, max);
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    return leap ? 29 : 28;
  }
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

function isoDateToText(value: string): string {
  const match = ISO_DATE.exec(value);
  return match === null ? "" : `${match[3]}/${match[2]}/${match[1]}`;
}

const DATE_SEPARATOR = /[/\-. ]/;

function maskDate(raw: string, options: MaskOptions = { pad: true }): string {
  // A pasted or autofilled ISO date ("1980-05-10") keeps its meaning.
  const iso = isoDateToText(raw.trim());
  if (iso.length > 0) return iso;
  // Day, month and year, filled digit by digit; a separator closes a one-digit day or month
  // ("5/10/1980" is 05/10/1980, not 51/01/980).
  const parts = ["", "", ""];
  let part = 0;
  for (const character of raw) {
    if (/\d/.test(character)) {
      if (part < 2 && (parts[part] ?? "").length === 2) part += 1;
      if (part === 2 && (parts[2] ?? "").length === 4) break;
      parts[part] = `${parts[part] ?? ""}${character}`;
    } else if (options.pad && part < 2 && DATE_SEPARATOR.test(character)) {
      const current = parts[part] ?? "";
      if (current.length === 1) {
        parts[part] = `0${current}`;
        part += 1;
      }
    }
  }
  return parts.filter((text) => text.length > 0).join("/");
}

type DateReading =
  | { readonly kind: "incomplete" }
  | { readonly kind: "impossible" }
  | { readonly kind: "date"; readonly iso: string };

function readDate(text: string): DateReading {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text);
  if (match === null) return { kind: "incomplete" };
  const [, day = "", month = "", year = ""] = match;
  const dayNumber = Number(day);
  const monthNumber = Number(month);
  const yearNumber = Number(year);
  if (
    yearNumber < 1 ||
    monthNumber < 1 ||
    monthNumber > 12 ||
    dayNumber < 1 ||
    dayNumber > daysInMonth(yearNumber, monthNumber)
  ) {
    return { kind: "impossible" };
  }
  return { kind: "date", iso: `${year}-${month}-${day}` };
}

export const DATE_TEXT: MaskedTextSpec = {
  placeholder: "dd/mm/aaaa",
  display: isoDateToText,
  mask: maskDate,
  parse(text) {
    const reading = readDate(text);
    return reading.kind === "date" ? reading.iso : "";
  },
  problem(text, min, max) {
    const reading = readDate(text);
    if (reading.kind === "incomplete") return "Data incompleta: use o formato dd/mm/aaaa.";
    if (reading.kind === "impossible") return "Data inexistente: confira o dia e o mês.";
    // ISO dates compare as strings.
    if (min !== undefined && ISO_DATE.test(min) && reading.iso < min) {
      return `Informe uma data a partir de ${isoDateToText(min)}.`;
    }
    if (max !== undefined && ISO_DATE.test(max) && reading.iso > max) {
      return `Informe uma data até ${isoDateToText(max)}.`;
    }
    return undefined;
  },
};

function isoTimeToText(value: string): string {
  // `HH:mm:ss` from the database shows as HH:mm.
  const match = /^(\d{2}):(\d{2})(?::\d{2})?$/.exec(value);
  return match === null ? "" : `${match[1]}:${match[2]}`;
}

function maskTime(raw: string): string {
  const digits = digitsOf(raw, 4);
  if (digits.length <= 2) return digits;
  return `${digits.slice(0, 2)}:${digits.slice(2)}`;
}

function readTime(text: string): "incomplete" | "impossible" | "time" {
  const match = ISO_TIME.exec(text);
  if (match === null) return "incomplete";
  return Number(match[1]) > 23 || Number(match[2]) > 59 ? "impossible" : "time";
}

export const TIME_TEXT: MaskedTextSpec = {
  placeholder: "hh:mm",
  display: isoTimeToText,
  mask: maskTime,
  parse(text) {
    return readTime(text) === "time" ? text : "";
  },
  problem(text, min, max) {
    const reading = readTime(text);
    if (reading === "incomplete") return "Horário incompleto: use o formato hh:mm.";
    if (reading === "impossible") return "Horário inválido: use de 00:00 a 23:59.";
    const minText = min === undefined ? "" : isoTimeToText(min);
    const maxText = max === undefined ? "" : isoTimeToText(max);
    if (minText.length > 0 && text < minText) return `Informe um horário a partir de ${minText}.`;
    if (maxText.length > 0 && text > maxText) return `Informe um horário até ${maxText}.`;
    return undefined;
  },
};

/** Where the caret goes in `masked` so that `digitsBefore` digits stay to its left. */
export function caretAfterDigits(masked: string, digitsBefore: number): number {
  if (digitsBefore <= 0) return 0;
  let seen = 0;
  for (let index = 0; index < masked.length; index += 1) {
    if (/\d/.test(masked.charAt(index))) seen += 1;
    if (seen === digitsBefore) return index + 1;
  }
  return masked.length;
}

export function countDigits(text: string): number {
  return text.replace(/\D/g, "").length;
}
