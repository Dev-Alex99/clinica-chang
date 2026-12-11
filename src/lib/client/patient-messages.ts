import { stripNonDigits } from "@/lib/validators/br";

/**
 * Texts the clinic sends a patient (WhatsApp) or issues about them. Each names the clinic that
 * sends it, given by the caller (the active clinic, `useActiveClinicName`): a patient of one
 * clinic must never read another clinic's name (spec 02).
 */

/** Phone digits with Brazil's country code, as `wa.me` expects; other lengths pass unchanged. */
export function buildWhatsAppBrazilDigits(rawPhone: string): string {
  const digits = stripNonDigits(rawPhone);
  if (digits.length === 10 || digits.length === 11) {
    return `55${digits}`;
  }
  return digits;
}

/** A chat with the phone when it has enough digits; otherwise WhatsApp asks for the contact. */
export function whatsAppHref(rawPhone: string, message: string): string {
  const digits = buildWhatsAppBrazilDigits(rawPhone);
  const text = encodeURIComponent(message);
  return digits.length >= 10
    ? `https://wa.me/${digits}?text=${text}`
    : `https://wa.me/?text=${text}`;
}

export function onboardingLinkMessage(
  clinicName: string,
  patientName: string,
  url: string,
): string {
  const name = patientName.trim();
  const greeting = name.length > 0 ? `Olá, ${name}!` : "Olá!";
  return `${greeting} Tudo bem? Para agilizar seu atendimento na ${clinicName}, preencha seu pré-cadastro pelo link seguro abaixo:\n${url}\n\nO link é de uso único e válido por 24 horas.`;
}

export function appointmentConfirmationMessage(
  clinicName: string,
  patientName: string,
  dateBr: string,
  timeBr: string,
  professionalName: string,
): string {
  return `Olá, ${patientName}! Confirmamos sua consulta na ${clinicName} em ${dateBr} às ${timeBr} com ${professionalName}?`;
}

/** A released document's link, opened with the last 4 digits of the patient's CPF. */
export function documentLinkMessage(
  clinicName: string,
  documentTitle: string,
  url: string,
  patientName: string | null,
): string {
  if (patientName === null) {
    return `Olá! Segue o link protegido do seu documento (${documentTitle}) da ${clinicName}. Para abrir o PDF, informe os 4 últimos dígitos do seu CPF: ${url}`;
  }
  return `Olá, ${patientName}! Seu documento (${documentTitle}) da ${clinicName} está disponível no link seguro abaixo:\n${url}\n\nPara abrir o PDF, informe os 4 últimos dígitos do seu CPF.`;
}

export function consentLinkMessage(clinicName: string, termTitle: string, url: string): string {
  return `Olá! Segue o link para leitura e assinatura digital do termo "${termTitle}" da ${clinicName}: ${url}`;
}

/** Body of a psychological attendance declaration; the time range shows when both ends are filled. */
export function attendanceDeclarationText(
  clinicName: string,
  patientName: string,
  dateBr: string,
  timeRange: { readonly start: string; readonly end: string },
): string {
  const start = timeRange.start.trim();
  const end = timeRange.end.trim();
  const timeFragment =
    start.length > 0 && end.length > 0 ? `, no período das ${start} às ${end}` : "";
  return `Declaro, para os devidos fins, que ${patientName} compareceu a atendimento psicológico clínico nesta unidade (${clinicName}) na data de ${dateBr}${timeFragment}, permanecendo sob acompanhamento profissional.`;
}
