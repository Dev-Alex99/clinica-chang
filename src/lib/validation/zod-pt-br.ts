import { z, ZodIssueCode } from "zod";
import type { ZodErrorMap, ZodIssueOptionalMessage } from "zod";
import { VITAL_SIGN_DEFINITIONS } from "@/lib/clinical/vital-sign-codes";

/**
 * The pt-BR wording of every Zod issue a schema did not word itself (qa 06/05). Importing this
 * module installs it as Zod's global error map, so a bound without a message ("max(350)") answers
 * "Informe um valor menor ou igual a 350." instead of Zod's English default. The API error
 * boundary (`src/lib/http/api-handler.ts`) and the browser entry (`src/instrumentation-client.ts`)
 * import it; a message written in the schema always wins over this map.
 *
 * When the issue's last path segment is a field with a known label (the vital signs), the
 * message names it: "PA Sistólica (mmHg): informe um valor menor ou igual a 350.".
 */

const FIELD_LABELS: ReadonlyMap<string, string> = new Map(
  Object.values(VITAL_SIGN_DEFINITIONS).map((definition) => [definition.field, definition.labelPt]),
);

const NUMBER_FORMAT = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 6 });

function formatBound(value: number | bigint): string {
  return NUMBER_FORMAT.format(value);
}

function formatDateBound(value: number | bigint): string {
  return new Date(Number(value)).toLocaleDateString("pt-BR", { timeZone: "UTC" });
}

function plural(count: number | bigint, singular: string, pluralForm: string): string {
  return `${formatBound(count)} ${Number(count) === 1 ? singular : pluralForm}`;
}

const EXPECTED_TYPE_MESSAGES: Readonly<Record<string, string>> = {
  string: "Informe um texto.",
  number: "Informe um número.",
  integer: "Informe um número inteiro.",
  bigint: "Informe um número inteiro.",
  boolean: "Informe sim ou não.",
  date: "Informe uma data válida.",
  array: "Informe uma lista.",
  object: "Dados inválidos.",
};

const STRING_FORMAT_MESSAGES: Readonly<Record<string, string>> = {
  email: "Informe um e-mail válido.",
  url: "Informe uma URL válida.",
  uuid: "Identificador inválido.",
  nanoid: "Identificador inválido.",
  cuid: "Identificador inválido.",
  cuid2: "Identificador inválido.",
  ulid: "Identificador inválido.",
  datetime: "Informe uma data e hora válidas.",
  date: "Informe uma data válida.",
  time: "Informe um horário válido.",
  duration: "Informe uma duração válida.",
  ip: "Informe um endereço IP válido.",
  cidr: "Informe um intervalo de IP válido.",
  emoji: "Use apenas emojis.",
  base64: "Formato inválido.",
  base64url: "Formato inválido.",
  jwt: "Formato inválido.",
  regex: "Formato inválido.",
};

function tooSmallMessage(issue: Extract<ZodIssueOptionalMessage, { code: "too_small" }>): string {
  const { minimum, inclusive, exact } = issue;
  switch (issue.type) {
    case "string":
      if (exact === true)
        return `Deve ter exatamente ${plural(minimum, "caractere", "caracteres")}.`;
      if (Number(minimum) <= 1 && inclusive) return "Campo obrigatório.";
      return `Deve ter no mínimo ${plural(minimum, "caractere", "caracteres")}.`;
    case "array":
    case "set":
      if (exact === true) return `Informe exatamente ${plural(minimum, "item", "itens")}.`;
      return `Informe pelo menos ${plural(minimum, "item", "itens")}.`;
    case "date":
      return inclusive
        ? `Informe uma data a partir de ${formatDateBound(minimum)}.`
        : `Informe uma data posterior a ${formatDateBound(minimum)}.`;
    case "number":
    case "bigint":
      if (exact === true) return `Informe o valor ${formatBound(minimum)}.`;
      return inclusive
        ? `Informe um valor maior ou igual a ${formatBound(minimum)}.`
        : `Informe um valor maior que ${formatBound(minimum)}.`;
  }
}

function tooBigMessage(issue: Extract<ZodIssueOptionalMessage, { code: "too_big" }>): string {
  const { maximum, inclusive, exact } = issue;
  switch (issue.type) {
    case "string":
      if (exact === true)
        return `Deve ter exatamente ${plural(maximum, "caractere", "caracteres")}.`;
      return `Deve ter no máximo ${plural(maximum, "caractere", "caracteres")}.`;
    case "array":
    case "set":
      if (exact === true) return `Informe exatamente ${plural(maximum, "item", "itens")}.`;
      return `Informe no máximo ${plural(maximum, "item", "itens")}.`;
    case "date":
      return inclusive
        ? `Informe uma data até ${formatDateBound(maximum)}.`
        : `Informe uma data anterior a ${formatDateBound(maximum)}.`;
    case "number":
    case "bigint":
      if (exact === true) return `Informe o valor ${formatBound(maximum)}.`;
      return inclusive
        ? `Informe um valor menor ou igual a ${formatBound(maximum)}.`
        : `Informe um valor menor que ${formatBound(maximum)}.`;
  }
}

function invalidStringMessage(
  issue: Extract<ZodIssueOptionalMessage, { code: "invalid_string" }>,
): string {
  const { validation } = issue;
  if (typeof validation === "string") {
    return STRING_FORMAT_MESSAGES[validation] ?? "Formato inválido.";
  }
  if ("includes" in validation) return `Deve conter "${validation.includes}".`;
  if ("startsWith" in validation) return `Deve começar com "${validation.startsWith}".`;
  return `Deve terminar com "${validation.endsWith}".`;
}

/** The pt-BR message of an issue, without the field label. */
export function ptBrIssueMessage(issue: ZodIssueOptionalMessage): string {
  switch (issue.code) {
    case ZodIssueCode.invalid_type:
      if (issue.received === "undefined" || issue.received === "null") {
        return "Campo obrigatório.";
      }
      return EXPECTED_TYPE_MESSAGES[issue.expected] ?? "Valor inválido.";
    case ZodIssueCode.too_small:
      return tooSmallMessage(issue);
    case ZodIssueCode.too_big:
      return tooBigMessage(issue);
    case ZodIssueCode.invalid_string:
      return invalidStringMessage(issue);
    case ZodIssueCode.invalid_enum_value:
    case ZodIssueCode.invalid_union_discriminator:
      return "Selecione uma opção válida.";
    case ZodIssueCode.invalid_date:
      return "Informe uma data válida.";
    case ZodIssueCode.not_multiple_of:
      return `Informe um múltiplo de ${formatBound(issue.multipleOf)}.`;
    case ZodIssueCode.not_finite:
      return "Informe um número válido.";
    case ZodIssueCode.unrecognized_keys:
      return `Campos não reconhecidos: ${issue.keys.join(", ")}.`;
    case ZodIssueCode.invalid_literal:
    case ZodIssueCode.invalid_union:
    case ZodIssueCode.invalid_arguments:
    case ZodIssueCode.invalid_return_type:
    case ZodIssueCode.invalid_intersection_types:
    case ZodIssueCode.custom:
      return "Valor inválido.";
  }
}

/** Label of the field at the end of `path`, when the platform knows one. */
function fieldLabelOf(path: readonly (string | number)[]): string | undefined {
  for (let index = path.length - 1; index >= 0; index -= 1) {
    const segment = path[index];
    if (typeof segment === "string") return FIELD_LABELS.get(segment);
  }
  return undefined;
}

function withLabel(label: string | undefined, message: string): string {
  if (label === undefined) return message;
  return `${label}: ${message.charAt(0).toLocaleLowerCase("pt-BR")}${message.slice(1)}`;
}

export const ptBrErrorMap: ZodErrorMap = (issue) => ({
  message: withLabel(fieldLabelOf(issue.path), ptBrIssueMessage(issue)),
});

z.setErrorMap(ptBrErrorMap);
