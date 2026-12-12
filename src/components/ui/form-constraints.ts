/*
 * The browser's constraint checks (`required`, `type="email"`, `minLength`, `min`/`max`…) with
 * the app's pt-BR messages in place of the browser's own, which follow its language (F01).
 */

export type ValidatableControl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

export function isValidatable(target: unknown): target is ValidatableControl {
  return (
    (target instanceof HTMLInputElement ||
      target instanceof HTMLSelectElement ||
      target instanceof HTMLTextAreaElement) &&
    target.willValidate
  );
}

function formatNumber(value: string): string {
  return value.replace(".", ",");
}

function lengthMessage(control: HTMLInputElement | HTMLTextAreaElement): string | undefined {
  // The browser flags lengths only after the user typed; values set by code are checked here too.
  const length = control.value.length;
  if (length === 0) return undefined;
  if (control.minLength > 0 && length < control.minLength) {
    return `Use ao menos ${control.minLength} caracteres.`;
  }
  if (control.maxLength >= 0 && length > control.maxLength) {
    return `Use no máximo ${control.maxLength} caracteres.`;
  }
  return undefined;
}

function missingMessage(control: ValidatableControl): string {
  if (control instanceof HTMLSelectElement) return "Selecione uma opção.";
  if (control instanceof HTMLInputElement && control.type === "checkbox") {
    return "Marque esta opção para continuar.";
  }
  if (control instanceof HTMLInputElement && control.type === "radio") {
    return "Escolha uma das opções.";
  }
  return "Preencha este campo.";
}

function typeMessage(control: ValidatableControl): string {
  if (control instanceof HTMLInputElement && control.type === "email") {
    return "Informe um e-mail válido (ex.: nome@clinica.com.br).";
  }
  if (control instanceof HTMLInputElement && control.type === "url") {
    return "Informe um endereço válido, começando com https://.";
  }
  return "Valor em formato inválido.";
}

/** The pt-BR message for the first constraint `control` breaks, or undefined when it is valid. */
export function constraintMessage(control: ValidatableControl): string | undefined {
  const { validity } = control;
  if (validity.valueMissing) return missingMessage(control);
  if (validity.badInput) return "Informe um número válido.";
  if (validity.typeMismatch) return typeMessage(control);
  if (!(control instanceof HTMLSelectElement)) {
    const length = lengthMessage(control);
    if (length !== undefined) return length;
  }
  if (control instanceof HTMLInputElement) {
    if (validity.rangeUnderflow)
      return `Informe um valor a partir de ${formatNumber(control.min)}.`;
    if (validity.rangeOverflow) return `Informe um valor até ${formatNumber(control.max)}.`;
    if (validity.stepMismatch) {
      return `Use valores de ${formatNumber(control.step)} em ${formatNumber(control.step)}.`;
    }
    if (validity.patternMismatch) {
      return control.title.length > 0 ? control.title : "Valor em formato inválido.";
    }
  }
  if (validity.customError) return control.validationMessage;
  return undefined;
}

function visibleText(element: Element): string {
  const copy = element.cloneNode(true);
  if (!(copy instanceof Element)) return "";
  for (const hidden of Array.from(copy.querySelectorAll('[aria-hidden="true"]'))) {
    hidden.remove();
  }
  // Some labels still spell the required mark as text ("Nome completo *").
  return (copy.textContent ?? "").trim().replace(/\s*\*$/, "");
}

/**
 * The visible name of a control, without the decorative required mark, for the summary. A
 * checkbox or radio is one option of a group: the group's legend names it.
 */
export function controlLabel(control: HTMLElement): string | null {
  const groupLegend =
    control instanceof HTMLInputElement && (control.type === "checkbox" || control.type === "radio")
      ? control.closest("fieldset")?.querySelector("legend")
      : null;
  if (groupLegend !== null && groupLegend !== undefined) {
    const text = visibleText(groupLegend);
    if (text.length > 0) return text;
  }
  const label =
    control instanceof HTMLInputElement ||
    control instanceof HTMLSelectElement ||
    control instanceof HTMLTextAreaElement
      ? control.labels?.[0]
      : undefined;
  if (label !== undefined) {
    const text = visibleText(label);
    if (text.length > 0) return text;
  }
  const ariaLabel = control.getAttribute("aria-label");
  return ariaLabel !== null && ariaLabel.length > 0 ? ariaLabel : null;
}
