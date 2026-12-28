import type { patients } from "@/db/schema";
import type { BiologicalSex, RaceColor } from "@/db/schema/enums";
import type {
  PrivacyDeclarant,
  PrivacyRecordAction,
  PrivacyRecordChannel,
} from "./privacy-record-kinds";

export const BIOLOGICAL_SEX_PT: Readonly<Record<BiologicalSex, string>> = {
  FEMALE: "Feminino",
  MALE: "Masculino",
  INTERSEX: "Intersexo",
  UNKNOWN: "Não informado",
};

export const RACE_COLOR_PT: Readonly<Record<RaceColor, string>> = {
  BRANCA: "Branca",
  PRETA: "Preta",
  PARDA: "Parda",
  AMARELA: "Amarela",
  INDIGENA: "Indígena",
  UNINFORMED: "Não informada",
};

export const PRIVACY_ACTION_PT: Readonly<Record<PrivacyRecordAction, string>> = {
  ACKNOWLEDGED: "Ciência registrada",
  GRANTED: "Autorizado",
  REVOKED: "Revogado",
};

export const PRIVACY_CHANNEL_PT: Readonly<Record<PrivacyRecordChannel, string>> = {
  ONBOARDING_LINK: "Link de pré-cadastro",
  RECEPTION: "Recepção presencial",
};

export const PRIVACY_DECLARANT_PT: Readonly<Record<PrivacyDeclarant, string>> = {
  PATIENT: "Titular (paciente)",
  GUARDIAN: "Responsável legal",
};

export const ART19_ORIGIN_PARAGRAPH =
  "Os dados cadastrais e de identificação são fornecidos diretamente pelo titular, por seu responsável legal (no caso de menores de 18 anos) ou coletados pela recepção no momento do cadastro presencial ou pelo link seguro de pré-cadastro. Os dados assistenciais são registrados exclusivamente pelos profissionais de saúde habilitados durante o atendimento clínico ou psicológico.";

export const ART19_PURPOSES_ITEMS: readonly (readonly [string, string])[] = [
  [
    "Cadastro, agendamento, recepção e atendimento assistencial",
    "Art. 7º, V (execução de contrato) e Art. 11, II, f (tutela da saúde por profissionais e serviços de saúde).",
  ],
  [
    "Prontuário, documentos clínicos, auditoria e normas dos Conselhos (CFM/CFP)",
    "Art. 11, II, a (cumprimento de obrigação legal ou regulatória) e Art. 11, II, f (tutela da saúde).",
  ],
  [
    "Proteção em urgências (alergias e contato de emergência)",
    "Art. 11, II, e (proteção da vida ou da incolumidade física do titular).",
  ],
  [
    "Cobrança, emissão de recibos e defesa regular de direitos",
    "Art. 7º, II (obrigação legal/fiscal), Art. 7º, V (execução de contrato) e Art. 11, II, d (exercício regular de direitos).",
  ],
  [
    "Usos opcionais (lembretes automáticos e uso de imagem fora do atendimento)",
    "Art. 7º, I e Art. 11, I (consentimento específico, destacado e revogável a qualquer momento, sem prejuízo do atendimento).",
  ],
];

export const ART19_RETENTION_ITEMS: readonly (readonly [string, string])[] = [
  [
    "Prontuário (médico e psicológico), documentos emitidos, anexos, TCLEs e trilha de auditoria",
    "Mínimo de 20 anos contados do último registro (Lei nº 13.787/2018, art. 6º; Resolução CFM nº 1.821/2007; Resolução CFP nº 01/2009). Registros assinados são imutáveis; retificações ocorrem exclusivamente por adendo.",
  ],
  [
    "Dados cadastrais, ciência do aviso e histórico de consentimentos",
    "Mantidos junto ao prontuário enquanto vigente o dever legal de guarda e como prova do que foi informado e autorizado (Art. 8º, §2º, LGPD).",
  ],
  [
    "Dados fiscais, registros de acesso a links públicos e dados baseados em consentimento",
    "Dados fiscais pelo prazo tributário aplicável; registros de acesso conforme o Marco Civil da Internet (art. 15); dados tratados somente por consentimento até revogação ou término da finalidade.",
  ],
];

export const ART19_SEGREGATION_TITLE =
  "AVISO DE SEGREGAÇÃO CLÍNICA E PSICOLÓGICA (CFM / CFP / LGPD)";

export const ART19_SEGREGATION_BODY =
  "Esta declaração administrativa (LGPD, Art. 19, II) apresenta exclusivamente dados cadastrais e metadados de governança de privacidade, não contendo evoluções médicas, diagnósticos, exames, prescrições ou anotações clínicas. Para obter a cópia integral do prontuário médico (em PDF ou em formato estruturado JSON para portabilidade), solicite ao(à) médico(a) responsável com registro CRM ativo. Registros psicológicos são mantidos em base estritamente segregada e criptografada (Resolução CFP nº 01/2009 e Resolução CFP nº 06/2019), com acesso exclusivo do(a) psicólogo(a) responsável com registro CRP ativo, não integrando esta declaração nem o prontuário médico.";

export function art19SharingItems(platformName: string): readonly (readonly [string, string])[] {
  return [
    [
      "Equipe de saúde da Clínica",
      "Acesso restrito por perfil profissional (recepção não acessa evoluções, diagnósticos, laudos ou psicologia).",
    ],
    [
      `Operadora ${platformName} e infraestrutura contratada`,
      "Hospedagem de servidores e cópias de segurança criptografadas, sob contrato com obrigações de sigilo e segurança.",
    ],
    [
      "Autoridades públicas e outros serviços de saúde",
      "Somente quando exigido por lei/ordem judicial ou quando necessário ao atendimento/a pedido do titular (Art. 11, §4º, LGPD). Os dados não são comercializados nem submetidos a ferramentas de IA de terceiros.",
    ],
  ];
}

export function formatCpfPtBr(cpf: string | null): string {
  if (cpf === null) return "Não informado";
  const digits = cpf.replace(/\D/g, "");
  return digits.length === 11
    ? `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9, 11)}`
    : cpf;
}

export function formatCnsPtBr(cns: string | null): string {
  if (cns === null) return "Não informado";
  const digits = cns.replace(/\D/g, "");
  return digits.length === 15
    ? `${digits.slice(0, 3)} ${digits.slice(3, 7)} ${digits.slice(7, 11)} ${digits.slice(11, 15)}`
    : cns;
}

export function formatDatePtBr(rawDate: string | null): string {
  if (rawDate === null) return "Não informada";
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(rawDate.trim());
  return match === null ? rawDate.trim() : `${match[3]}/${match[2]}/${match[1]}`;
}

export function buildPatientAddress(patient: typeof patients.$inferSelect): string {
  const street = patient.addressStreet?.trim() ?? "";
  const number = patient.addressNumber?.trim() ?? "";
  const complement = patient.addressComplement?.trim() ?? "";
  const neighborhood = patient.addressNeighborhood?.trim() ?? "";
  const city = patient.addressCity?.trim() ?? "";
  const uf = patient.addressUf?.trim().toUpperCase() ?? "";
  const cep = patient.addressCep?.trim() ?? "";
  const streetPart = [street, number.length > 0 ? `nº ${number}` : "", complement]
    .filter((part) => part.length > 0)
    .join(", ");
  const cityUfPart = city.length > 0 && uf.length > 0 ? `${city}/${uf}` : city;
  const cepPart =
    cep.length === 8
      ? `CEP ${cep.slice(0, 5)}-${cep.slice(5)}`
      : cep.length > 0
        ? `CEP ${cep}`
        : "";
  const segments = [streetPart, neighborhood, cityUfPart, cepPart].filter((s) => s.length > 0);
  return segments.length > 0 ? segments.join(" - ") : "Não informado";
}
