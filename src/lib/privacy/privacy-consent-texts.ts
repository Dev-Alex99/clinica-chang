import type { OptionalConsentSubject, PrivacyRecordSubject } from "./privacy-record-kinds";

/**
 * The pt-BR wording of the pre-cadastro's Parte A (acknowledgement) and Parte B (optional
 * consents), from docs/legal/termo-de-consentimento-cadastro.md. Its version is
 * `PRIVACY_TEXT_VERSION`: changing a text here means raising it. No server dependencies.
 */
export const PRIVACY_NOTICE_ACKNOWLEDGEMENT_LEAD = "Li e entendi o";
export const PRIVACY_NOTICE_LINK_LABEL = "Aviso de Privacidade";

export function privacyNoticeAcknowledgementTail(clinicName: string): string {
  return `da ${clinicName}. Sei que meus dados pessoais e de saúde serão tratados para o meu atendimento, conforme a Lei Geral de Proteção de Dados (Lei nº 13.709/2018), e que o prontuário é guardado pelo prazo exigido em lei.`;
}

export const PRIVACY_NOTICE_ACKNOWLEDGEMENT_HINT =
  "Os dados necessários ao seu atendimento são tratados para a proteção da sua saúde e para cumprir obrigações legais, sem depender de consentimento. Dúvidas ou pedidos sobre seus dados: veja os contatos no Aviso de Privacidade ou fale na recepção.";

export const OPTIONAL_CONSENTS_INTRO =
  "Estas autorizações são opcionais. Se você não marcar, seu atendimento acontece normalmente. Você pode mudar de ideia a qualquer momento, na recepção ou pelos contatos do Aviso de Privacidade.";

export const OPTIONAL_CONSENT_TITLES: Readonly<Record<OptionalConsentSubject, string>> = {
  REMINDERS: "Lembretes e avisos",
  IMAGE_USE: "Uso de imagem",
};

export function optionalConsentText(subject: OptionalConsentSubject, clinicName: string): string {
  switch (subject) {
    case "REMINDERS":
      return `Autorizo a ${clinicName} a me enviar lembretes de consulta, confirmações de agendamento e avisos de documentos disponíveis pelo WhatsApp e/ou e-mail informados neste cadastro.`;
    case "IMAGE_USE":
      return `Autorizo a ${clinicName} a usar fotografias ou vídeos em que eu possa ser identificado(a) para divulgação institucional e ensino, sem remuneração, até que eu revogue esta autorização.`;
  }
}

/** How the reception's ficha names each subject. */
export const PRIVACY_SUBJECT_LABELS: Readonly<Record<PrivacyRecordSubject, string>> = {
  PRIVACY_NOTICE: "Ciência do Aviso de Privacidade",
  REMINDERS: "Lembretes e avisos (opcional)",
  IMAGE_USE: "Uso de imagem (opcional)",
};
