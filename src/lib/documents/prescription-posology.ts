import { z } from "zod";
import { normalizeSearchText } from "@/lib/catalogs/normalize-search-text";

/**
 * Structured posology of a prescription item (spec 03, D9): the route from a closed list, the
 * duration as days, continuous use or "as needed", and frequency shortcuts. Shared by the
 * prescription builder, the issuing service, the template content and the PDF renderer.
 * Prescriptions issued before keep their free text (`duration.kind = "TEXT"`, a free route).
 */

export const PRESCRIPTION_ROUTES = [
  "ORAL",
  "SUBLINGUAL",
  "TOPICAL",
  "OPHTHALMIC",
  "OTIC",
  "NASAL",
  "INHALED",
  "RECTAL",
  "VAGINAL",
  "INTRAMUSCULAR",
  "SUBCUTANEOUS",
  "INTRAVENOUS",
  "TRANSDERMAL",
] as const;
export type PrescriptionRoute = (typeof PRESCRIPTION_ROUTES)[number];

/** As printed on the prescription. */
export const PRESCRIPTION_ROUTE_LABELS: Readonly<Record<PrescriptionRoute, string>> = {
  ORAL: "Via oral",
  SUBLINGUAL: "Via sublingual",
  TOPICAL: "Via tópica",
  OPHTHALMIC: "Via oftálmica",
  OTIC: "Via otológica",
  NASAL: "Via nasal",
  INHALED: "Via inalatória",
  RECTAL: "Via retal",
  VAGINAL: "Via vaginal",
  INTRAMUSCULAR: "Via intramuscular",
  SUBCUTANEOUS: "Via subcutânea",
  INTRAVENOUS: "Via intravenosa",
  TRANSDERMAL: "Via transdérmica",
};

export function isPrescriptionRoute(value: unknown): value is PrescriptionRoute {
  return PRESCRIPTION_ROUTES.some((route) => route === value);
}

export const prescriptionRouteSchema = z.enum(PRESCRIPTION_ROUTES, {
  errorMap: () => ({ message: "Escolha a via de administração da lista." }),
});

export const MAX_PRESCRIPTION_DAYS = 365;
const DAYS_MESSAGE = `A duração deve ser de 1 a ${MAX_PRESCRIPTION_DAYS} dias.`;

export type PrescriptionDuration =
  | { readonly kind: "DAYS"; readonly days: number }
  | { readonly kind: "CONTINUOUS" }
  | { readonly kind: "AS_NEEDED" }
  /** Free text of prescriptions issued before D9; the builder never produces it. */
  | { readonly kind: "TEXT"; readonly text: string };

export type StructuredPrescriptionDuration = Exclude<
  PrescriptionDuration,
  { readonly kind: "TEXT" }
>;

const daysDurationSchema = z.object({
  kind: z.literal("DAYS"),
  days: z
    .number({ invalid_type_error: DAYS_MESSAGE, required_error: DAYS_MESSAGE })
    .int(DAYS_MESSAGE)
    .min(1, DAYS_MESSAGE)
    .max(MAX_PRESCRIPTION_DAYS, DAYS_MESSAGE),
});
const continuousDurationSchema = z.object({ kind: z.literal("CONTINUOUS") });
const asNeededDurationSchema = z.object({ kind: z.literal("AS_NEEDED") });
const textDurationSchema = z.object({
  kind: z.literal("TEXT"),
  text: z.string().trim().min(1).max(120),
});

const DURATION_KIND_MESSAGE = "Escolha a duração: número de dias, uso contínuo ou se necessário.";

function durationErrorMap(
  issue: z.ZodIssueOptionalMessage,
  ctx: z.ErrorMapCtx,
): { message: string } {
  return issue.code === "invalid_union_discriminator" || issue.code === "invalid_type"
    ? { message: DURATION_KIND_MESSAGE }
    : { message: ctx.defaultError };
}

/** A duration as a new prescription sends it: never free text. */
export const prescriptionDurationSchema = z.discriminatedUnion(
  "kind",
  [daysDurationSchema, continuousDurationSchema, asNeededDurationSchema],
  { errorMap: durationErrorMap },
);

/**
 * A duration as stored: structured, or the free text of an earlier prescription, which an
 * old payload holds as a plain string and which reads back as `TEXT`.
 */
export const storedPrescriptionDurationSchema = z.preprocess(
  (value) => {
    if (typeof value !== "string") {
      return value;
    }
    return value.trim().length === 0 ? undefined : { kind: "TEXT", text: value };
  },
  z
    .discriminatedUnion(
      "kind",
      [daysDurationSchema, continuousDurationSchema, asNeededDurationSchema, textDurationSchema],
      {
        errorMap: durationErrorMap,
      },
    )
    .optional(),
);

function daysText(days: number): string {
  return days === 1 ? "1 dia" : `${days} dias`;
}

/** The duration as text, e.g. "7 dias", "Uso contínuo", "Se necessário" or the legacy text. */
export function durationText(duration: PrescriptionDuration): string {
  switch (duration.kind) {
    case "DAYS":
      return daysText(duration.days);
    case "CONTINUOUS":
      return "Uso contínuo";
    case "AS_NEEDED":
      return "Se necessário";
    case "TEXT":
      return duration.text;
  }
}

/** The route as text: the pt-BR label of a listed route, or the free text of an earlier prescription. */
export function routeText(route: string): string {
  return isPrescriptionRoute(route) ? PRESCRIPTION_ROUTE_LABELS[route] : route;
}

/** The posology details of a printed item line: "Via oral", "Duração: 7 dias", "Uso contínuo"... */
export function printedPosologyDetails(item: {
  readonly route?: string | undefined;
  readonly frequency?: string | undefined;
  readonly duration?: PrescriptionDuration | undefined;
  readonly instructions?: string | undefined;
}): string[] {
  const details: string[] = [];
  const detail = (label: string, value: string | undefined): void => {
    if (value !== undefined && value.trim().length > 0) {
      details.push(`${label}: ${value.trim()}`);
    }
  };
  if (item.route !== undefined && isPrescriptionRoute(item.route)) {
    details.push(PRESCRIPTION_ROUTE_LABELS[item.route]);
  } else {
    detail("Via", item.route);
  }
  detail("Posologia", item.frequency);
  const duration = item.duration;
  if (duration?.kind === "DAYS") {
    details.push(`Duração: ${daysText(duration.days)}`);
  } else if (duration?.kind === "CONTINUOUS" || duration?.kind === "AS_NEEDED") {
    details.push(durationText(duration));
  } else {
    detail("Duração", duration?.text);
  }
  detail("Orientações", item.instructions);
  return details;
}

/** Frequency shortcuts of the builder; the field still takes free text. */
export const PRESCRIPTION_FREQUENCY_SHORTCUTS = [
  "1x ao dia",
  "12/12h",
  "8/8h",
  "6/6h",
  "Dose única",
] as const;

const ROUTE_KEYWORDS: readonly (readonly [string, PrescriptionRoute])[] = [
  ["sublingual", "SUBLINGUAL"],
  ["oral", "ORAL"],
  ["topic", "TOPICAL"],
  ["oftalm", "OPHTHALMIC"],
  ["ocular", "OPHTHALMIC"],
  ["otolog", "OTIC"],
  ["otic", "OTIC"],
  ["nasal", "NASAL"],
  ["inalat", "INHALED"],
  ["nebuliz", "INHALED"],
  ["retal", "RECTAL"],
  ["vaginal", "VAGINAL"],
  ["intramuscular", "INTRAMUSCULAR"],
  ["subcutane", "SUBCUTANEOUS"],
  ["intravenos", "INTRAVENOUS"],
  ["endovenos", "INTRAVENOUS"],
  ["transderm", "TRANSDERMAL"],
];

/** The listed route a free text names ("Via Oral", "Uso Tópico", "Nebulização"), or null. */
export function routeFromText(text: string | undefined): PrescriptionRoute | null {
  if (text === undefined) {
    return null;
  }
  if (isPrescriptionRoute(text)) {
    return text;
  }
  const normalized = normalizeSearchText(text);
  return ROUTE_KEYWORDS.find(([keyword]) => normalized.includes(keyword))?.[1] ?? null;
}

/** The structured duration a free text states ("7 dias", "8 semanas", "Uso contínuo"), or null. */
export function durationFromText(text: string | undefined): StructuredPrescriptionDuration | null {
  const normalized = normalizeSearchText(text ?? "");
  if (normalized.length === 0) {
    return null;
  }
  if (/\bcontinuo\b/.test(normalized)) {
    return { kind: "CONTINUOUS" };
  }
  if (/se necessario|conforme (crise|necessidade)|se precisar/.test(normalized)) {
    return { kind: "AS_NEEDED" };
  }
  const match = /^(\d+)\s*(dias?|semanas?|mes|meses)$/.exec(normalized);
  if (match === null) {
    return null;
  }
  const amount = Number(match[1]);
  const unit = match[2] ?? "";
  const days = unit.startsWith("dia")
    ? amount
    : unit.startsWith("semana")
      ? amount * 7
      : amount * 30;
  return days >= 1 && days <= MAX_PRESCRIPTION_DAYS ? { kind: "DAYS", days } : null;
}
