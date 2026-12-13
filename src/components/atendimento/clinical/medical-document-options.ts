import type { MedicalDocumentType } from "./template-strip";

export interface MedicalDocumentOption {
  readonly value: MedicalDocumentType;
  readonly label: string;
  readonly defaultTitle: string;
  /** The body's label: it states when the body is required (QA F01). */
  readonly bodyLabel: string;
  readonly bodyPlaceholder: string;
  /** What the doctor must add when the document is issued without a body nor structured items. */
  readonly missingContentMessage: string;
}

/** The documents of the "Novo documento" form, in the order of its select. */
export const MEDICAL_DOC_OPTIONS: readonly MedicalDocumentOption[] = [
  {
    value: "PRESCRIPTION",
    label: "Receituário Médico",
    defaultTitle: "Receituário Médico",
    bodyLabel: "Orientações gerais (obrigatórias sem medicamentos)",
    bodyPlaceholder:
      "Orientações adicionais de uso, hidratação, sinais de alarme ou prescrição livre...",
    missingContentMessage: "Adicione ao menos um medicamento ou escreva as orientações gerais.",
  },
  {
    value: "EXAM_REQUEST",
    label: "Solicitação de Exames",
    defaultTitle: "Solicitação de Exames Complementares",
    bodyLabel: "Indicação clínica (obrigatória sem exames)",
    bodyPlaceholder: "Hipótese diagnóstica ou justificativa clínica dos exames solicitados...",
    missingContentMessage: "Adicione ao menos um exame ou escreva a indicação clínica.",
  },
  {
    value: "MEDICAL_CERTIFICATE",
    label: "Atestado Médico",
    defaultTitle: "Atestado Médico",
    bodyLabel: "Texto do atestado (obrigatório)",
    bodyPlaceholder:
      "Atesto para os devidos fins que o(a) paciente acima identificado(a) esteve sob meus cuidados médicos nesta data, necessitando de afastamento de suas atividades.",
    missingContentMessage: "Escreva o texto do atestado.",
  },
  {
    value: "REFERRAL",
    label: "Encaminhamento",
    defaultTitle: "Guia de Encaminhamento Médico",
    bodyLabel: "Justificativa clínica (obrigatória)",
    bodyPlaceholder:
      "Encaminho o(a) paciente para avaliação especializada devido ao quadro clínico descrito...",
    missingContentMessage: "Escreva a justificativa clínica do encaminhamento.",
  },
  {
    value: "ULTRASOUND_REPORT",
    label: "Laudo de Ultrassonografia",
    defaultTitle: "Laudo de Ultrassonografia",
    bodyLabel: "Descrição complementar (obrigatória sem achados nem impressão)",
    bodyPlaceholder: "Informações complementares ao laudo, se necessário...",
    missingContentMessage:
      "Adicione ao menos um achado ou a impressão diagnóstica, ou escreva a descrição do exame.",
  },
  {
    value: "ANAPHYLAXIS_ACTION_PLAN",
    label: "Plano de Ação de Anafilaxia",
    defaultTitle: "Plano de Ação de Anafilaxia",
    bodyLabel: "Orientações adicionais (opcional)",
    bodyPlaceholder: "Contatos de emergência, cuidados na escola, outras orientações...",
    missingContentMessage: "Informe a medicação de resgate.",
  },
];
