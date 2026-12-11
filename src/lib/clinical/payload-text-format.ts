/** pt-BR formatting shared by the readable lines of the specialty payloads. */

export const NUMBER_PT_BR = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 2 });

export function hasText(value: string | null | undefined): value is string {
  return value !== null && value !== undefined && value.trim().length > 0;
}

/** `Rótulo: valor`, or nothing when the value is empty. */
export function labelled(label: string, value: string | null | undefined): string[] {
  return hasText(value) ? [`${label}: ${value.trim()}`] : [];
}

export function hasNumber(value: number | null | undefined): value is number {
  return value !== null && value !== undefined;
}

/** `AAAA-MM-DD` as `DD/MM/AAAA`. */
export function isoDatePtBr(isoDate: string): string {
  const [year, month, day] = isoDate.split("-");
  return `${day ?? ""}/${month ?? ""}/${year ?? ""}`;
}
