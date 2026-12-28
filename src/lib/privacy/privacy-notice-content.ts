import type { PrivacyNoticeClinic } from "./privacy-notice-service";

/**
 * The patient privacy notice of one clinic, in pt-BR, built from
 * docs/legal/aviso-de-privacidade-paciente.md with the clinic's own data filled in. Every
 * bracketed blank of the draft is either filled from the clinic's settings or phrased without it:
 * the page never shows a placeholder. Version: `PRIVACY_NOTICE_VERSION_LABEL`.
 */
export const PRIVACY_NOTICE_VERSION_LABEL = "Versão 0.1";
export const PRIVACY_NOTICE_UPDATED_AT_LABEL = "16/12/2026";

export interface PrivacyNoticeContact {
  /** `true` when the clinic named no encarregado: the notice gives the clinic's own contact. */
  readonly isClinicFallback: boolean;
  readonly name: string | null;
  readonly email: string | null;
  readonly phone: string | null;
}

export interface PrivacyNoticeTable {
  readonly head: readonly [string, string];
  readonly rows: readonly (readonly [string, string])[];
}

export interface PrivacyNoticeSection {
  readonly id: string;
  readonly title: string;
  readonly paragraphs: readonly string[];
  readonly items?: readonly string[];
  readonly table?: PrivacyNoticeTable;
  readonly closing?: readonly string[];
}

export interface PrivacyNotice {
  readonly title: string;
  readonly clinicName: string;
  readonly contact: PrivacyNoticeContact;
  readonly sections: readonly PrivacyNoticeSection[];
  readonly footer: string;
}

export function privacyNoticeContact(clinic: PrivacyNoticeClinic): PrivacyNoticeContact {
  if (clinic.dpoName !== null || clinic.dpoEmail !== null || clinic.dpoPhone !== null) {
    return {
      isClinicFallback: false,
      name: clinic.dpoName,
      email: clinic.dpoEmail,
      phone: clinic.dpoPhone,
    };
  }
  return { isClinicFallback: true, name: null, email: clinic.email, phone: clinic.phone };
}

/** The contact lines of section 1, with only the data the clinic has. */
function contactItems(contact: PrivacyNoticeContact): string[] {
  const items: string[] = [];
  if (contact.name !== null) items.push(`Nome: ${contact.name}`);
  if (contact.email !== null) items.push(`E-mail: ${contact.email}`);
  if (contact.phone !== null) items.push(`Telefone/WhatsApp: ${contact.phone}`);
  items.push("Atendimento presencial: na recepção da Clínica, no horário de funcionamento");
  return items;
}

function controllerParagraph(clinic: PrivacyNoticeClinic): string {
  const cnpj = clinic.cnpj === null ? "" : `, inscrita no CNPJ sob o nº ${clinic.cnpj}`;
  const address = clinic.address.length === 0 ? "" : `, com endereço em ${clinic.address}`;
  return `A ${clinic.legalName}${cnpj}${address} ("Clínica"), é a controladora dos seus dados pessoais, nos termos da Lei Geral de Proteção de Dados Pessoais (Lei nº 13.709/2018 — "LGPD"). É a Clínica que decide como e para que seus dados são usados.`;
}

function whoSection(
  clinic: PrivacyNoticeClinic,
  platformName: string,
  contact: PrivacyNoticeContact,
): PrivacyNoticeSection {
  return {
    id: "controladora",
    title: "1. Quem cuida dos seus dados",
    paragraphs: [
      controllerParagraph(clinic),
      `Para organizar o atendimento e o prontuário eletrônico, a Clínica utiliza a plataforma ${platformName}, que atua como operadora: ela trata os dados apenas para prestar o serviço à Clínica e segundo as instruções da Clínica, sem usá-los para fins próprios.`,
      contact.isClinicFallback
        ? "Encarregado pelo tratamento de dados (DPO): a Clínica ainda não indicou uma pessoa específica. Enquanto isso, fale com a própria Clínica:"
        : "Encarregado pelo tratamento de dados (DPO):",
    ],
    items: contactItems(contact),
  };
}

const DATA_SECTION: PrivacyNoticeSection = {
  id: "dados",
  title: "2. Quais dados tratamos",
  paragraphs: [],
  table: {
    head: ["Categoria e exemplos", "De onde vêm"],
    rows: [
      [
        "Identificação: nome civil, nome social, CPF, Cartão Nacional de Saúde (CNS), data de nascimento, sexo, raça/cor (padrão IBGE / e-SUS), nome da mãe",
        "Você, seu responsável legal ou a recepção",
      ],
      [
        "Contato e endereço: telefone (e se é WhatsApp), e-mail, endereço com CEP",
        "Você ou a recepção",
      ],
      [
        "Responsável legal (menores de 18 anos): nome, parentesco e CPF do responsável",
        "O responsável",
      ],
      ["Contato de emergência: nome e telefone", "Você"],
      [
        "Dados de saúde (dados sensíveis): alergias, histórico, anamnese, evolução (SOAP), diagnósticos (CID-10 / CIAP-2), sinais vitais, resultados e pedidos de exames, prescrições, atestados, laudos, imagens de ultrassom e outros anexos",
        "Profissionais de saúde da Clínica e você",
      ],
      [
        "Registros de psicologia: registro documental das sessões",
        "Somente o(a) psicólogo(a) responsável (ver item 6)",
      ],
      [
        "Termos de consentimento (TCLE) assinados: texto do termo, assinatura desenhada na tela, nome e CPF de quem assinou, data, hora e endereço IP",
        "Você ou seu responsável, pelo link enviado",
      ],
      [
        "Ciência deste aviso e autorizações opcionais: versão do texto, data, hora, canal e, pelo link, endereço IP",
        "Você, seu responsável ou a recepção",
      ],
      [
        "Agenda e atendimento: consultas marcadas, chegada, fila, chamadas",
        "Recepção e profissionais",
      ],
      ["Financeiro: pagamentos e recibos emitidos pela Clínica", "Recepção"],
      [
        "Registros de acesso: endereço IP e navegador usados ao abrir links públicos (pré-cadastro, termos, documentos)",
        "Gerados automaticamente",
      ],
    ],
  },
  closing: [
    'Não pedimos dados que não sejam necessários ao atendimento. Campos marcados como "(opcional)" podem ficar em branco.',
  ],
};

const PURPOSES_SECTION: PrivacyNoticeSection = {
  id: "finalidades",
  title: "3. Para que usamos seus dados e com qual base legal",
  paragraphs: [
    "Dados de saúde são dados pessoais sensíveis (art. 5º, II, da LGPD) e só podem ser tratados nas hipóteses do art. 11 da LGPD. A maior parte do tratamento não depende do seu consentimento, porque é necessária para cuidar da sua saúde e para cumprir a lei:",
  ],
  table: {
    head: ["Finalidade", "Base legal (LGPD)"],
    rows: [
      [
        "Cadastro, agendamento, recepção, fila e chamada para o consultório",
        "Art. 7º, V (procedimentos preliminares e execução do contrato de prestação de serviços de saúde) e art. 11, II, f (tutela da saúde)",
      ],
      [
        "Consultas, exames, prescrições, atestados, laudos e demais atos de cuidado em saúde",
        "Art. 11, II, f — tutela da saúde, em procedimento realizado por profissionais de saúde ou serviços de saúde",
      ],
      [
        "Manter o prontuário pelo prazo legal, emitir documentos exigidos por normas sanitárias e dos conselhos profissionais (CFM, CFP), atender autoridades",
        "Art. 11, II, a — cumprimento de obrigação legal ou regulatória",
      ],
      [
        "Consultar alergias e contato de emergência em situação de urgência",
        "Art. 11, II, e — proteção da vida ou da incolumidade física",
      ],
      [
        "Registrar quem acessou ou alterou seu prontuário (trilha de auditoria) e proteger o sistema contra fraudes e acessos indevidos",
        "Art. 11, II, a e g; art. 7º, II e IX",
      ],
      ["Cobrança e recibos", "Art. 7º, II (obrigação legal/fiscal) e V (execução de contrato)"],
      [
        "Defender direitos da Clínica e dos profissionais em processos",
        "Art. 11, II, d — exercício regular de direitos",
      ],
      [
        "Usos opcionais que não fazem parte do atendimento (ver item 4)",
        "Art. 11, I — consentimento específico e destacado, que você pode negar ou revogar a qualquer momento",
      ],
    ],
  },
  closing: [
    "Se você não fornecer os dados obrigatórios de identificação e saúde, a Clínica pode não conseguir realizar o atendimento com segurança.",
  ],
};

const OPTIONAL_USES_SECTION: PrivacyNoticeSection = {
  id: "usos-opcionais",
  title: "4. Usos opcionais (dependem do seu consentimento)",
  paragraphs: ["Pediremos seu consentimento separado, em caixa própria, antes de:"],
  items: [
    "enviar lembretes de consulta, confirmações e avisos por WhatsApp ou e-mail de forma automática ou de relacionamento (hoje o sistema não envia mensagens automáticas);",
    "usar sua imagem (fotos ou vídeos) para fins que não sejam o seu próprio atendimento, como divulgação ou ensino;",
    "imprimir o código CID-10 em um atestado médico (Resolução CFM nº 1.658/2002 — a autorização é pedida no momento da emissão do atestado).",
  ],
  closing: [
    "Negar ou revogar esses consentimentos não afeta o seu atendimento. A revogação é feita na recepção ou pelos contatos do item 1 e fica registrada, sem apagar o histórico.",
  ],
};

function communicationSection(platformName: string): PrivacyNoticeSection {
  return {
    id: "comunicacao",
    title: "5. Como a Clínica se comunica com você",
    paragraphs: [],
    items: [
      `Links seguros. A recepção pode enviar a você, pelo WhatsApp ou outro canal da própria Clínica, links para: preencher o pré-cadastro (uso único, válido por 24 horas), assinar um termo de consentimento (válido por 24 horas) ou baixar um documento emitido (válido pelo prazo escolhido pela Clínica, até 30 dias; para abrir o PDF são pedidos os 4 últimos dígitos do seu CPF, com limite de tentativas). Esses links são enviados a partir do aplicativo de WhatsApp da Clínica: o ${platformName} não envia mensagens automáticas.`,
      "Painel da sala de espera (TV). Para chamá-lo ao consultório, a TV mostra a senha e, por padrão, o nome de forma abreviada; o nome completo (ou o nome social, quando informado) só aparece se a Clínica tiver habilitado essa opção.",
    ],
  };
}

const PSYCHOLOGY_SECTION: PrivacyNoticeSection = {
  id: "psicologia",
  title: "6. Registros de psicologia",
  paragraphs: [
    'Em cumprimento à Resolução CFP nº 01/2009 e ao Código de Ética do Psicólogo, o registro das sessões de psicologia fica separado do prontuário médico, criptografado e acessível apenas ao(à) psicólogo(a) responsável pelo seu acompanhamento (ou a quem receber a transferência formal do prontuário). Médicos, recepção e administração da Clínica não têm acesso ao conteúdo das sessões. O(a) psicólogo(a) pode, de forma voluntária, registrar uma síntese breve e não invasiva para a equipe ("síntese multiprofissional").',
  ],
};

function sharingSection(platformName: string): PrivacyNoticeSection {
  return {
    id: "compartilhamento",
    title: "7. Com quem compartilhamos",
    paragraphs: [
      "Seus dados não são vendidos nem usados para publicidade. Eles podem ser compartilhados apenas com:",
    ],
    items: [
      "profissionais de saúde da Clínica envolvidos no seu cuidado, cada um com acesso limitado ao necessário para sua função (a recepção, por exemplo, não vê evoluções, diagnósticos, laudos nem notas de psicologia);",
      `a operadora da plataforma ${platformName} e os fornecedores de infraestrutura que ela contrata (hospedagem de servidores e cópias de segurança criptografadas), sempre sob contrato e com obrigações de sigilo e segurança;`,
      "autoridades públicas, quando houver obrigação legal ou ordem judicial (por exemplo, notificação compulsória de doenças);",
      "outros serviços de saúde, laboratórios ou planos de saúde, somente quando necessário ao seu atendimento ou a seu pedido, nos limites do art. 11, § 4º, da LGPD.",
    ],
    closing: [
      "A Clínica não utiliza ferramentas de inteligência artificial de terceiros para analisar seu prontuário.",
    ],
  };
}

const TRANSFER_SECTION: PrivacyNoticeSection = {
  id: "transferencia",
  title: "8. Transferência internacional",
  paragraphs: [
    "As cópias de segurança poderão ser armazenadas em serviço de nuvem localizado fora do Brasil (Cloudflare R2). Nesse caso, as cópias são criptografadas antes de sair do servidor (GPG, AES-256), com chave que fica apenas em poder da operadora, e a transferência segue as garantias do art. 33 da LGPD e da Resolução CD/ANPD nº 19/2024.",
  ],
};

const RETENTION_SECTION: PrivacyNoticeSection = {
  id: "prazos",
  title: "9. Por quanto tempo guardamos",
  paragraphs: [],
  table: {
    head: ["Dado", "Prazo"],
    rows: [
      [
        "Prontuário (médico e de psicologia), documentos emitidos, anexos, termos assinados e trilha de auditoria do prontuário",
        "No mínimo 20 anos contados do último registro (Lei nº 13.787/2018, art. 6º; Resolução CFM nº 1.821/2007). Depois desse prazo, o prontuário poderá ser eliminado de forma segura ou devolvido a você.",
      ],
      [
        "Dados de cadastro (identificação, contato, endereço)",
        "Enquanto houver prontuário ativo, pois fazem parte dele",
      ],
      ["Dados financeiros e fiscais", "Pelo prazo exigido pela legislação fiscal e tributária"],
      [
        "Registros de acesso a links públicos",
        "Pelo prazo exigido em lei (Marco Civil da Internet, art. 15)",
      ],
      [
        "Ciência deste aviso e registros de consentimento",
        "Junto ao prontuário, como prova do que foi informado e autorizado",
      ],
      [
        "Dados tratados com base no consentimento",
        "Até você revogar o consentimento ou a finalidade terminar",
      ],
    ],
  },
  closing: [
    "Registros clínicos assinados não podem ser apagados nem alterados: correções são feitas por adendo, que fica registrado junto ao original.",
  ],
};

const SECURITY_SECTION: PrivacyNoticeSection = {
  id: "seguranca",
  title: "10. Como protegemos seus dados",
  paragraphs: [
    "Entre outras medidas: conexão criptografada (HTTPS); senhas individuais guardadas com algoritmo de hash forte; verificação em duas etapas obrigatória para administração, medicina e psicologia; bloqueio automático por inatividade; controle de acesso por perfil profissional; isolamento entre clínicas que usam a mesma plataforma; criptografia adicional das notas de psicologia; registros assinados imutáveis com código de integridade; registro de todos os acessos e alterações ao prontuário; cópias de segurança diárias.",
    "Nenhum sistema é 100% invulnerável. Se ocorrer um incidente de segurança que possa trazer risco ou dano relevante a você, a Clínica comunicará você e a Autoridade Nacional de Proteção de Dados (ANPD), nos termos do art. 48 da LGPD e da Resolução CD/ANPD nº 15/2024.",
  ],
};

const RIGHTS_SECTION: PrivacyNoticeSection = {
  id: "direitos",
  title: "11. Seus direitos (art. 18 da LGPD)",
  paragraphs: ["Você pode pedir, a qualquer momento e gratuitamente:"],
  items: [
    "confirmação de que tratamos seus dados;",
    "acesso aos seus dados — incluindo cópia integral do seu prontuário médico em PDF (a cópia do registro de psicologia é solicitada diretamente ao(à) psicólogo(a) responsável);",
    "correção de dados incompletos, inexatos ou desatualizados (dados de cadastro são corrigidos na recepção; informações clínicas são corrigidas por adendo do profissional);",
    "anonimização, bloqueio ou eliminação de dados desnecessários, excessivos ou tratados em desconformidade com a LGPD;",
    "portabilidade dos dados, nos termos da regulamentação da ANPD;",
    "eliminação dos dados tratados com base no seu consentimento — exceto os que a Clínica é obrigada a guardar por lei, como o prontuário (art. 16, I, da LGPD);",
    "informação sobre as entidades com quem a Clínica compartilhou seus dados;",
    "informação sobre a possibilidade de não consentir e suas consequências;",
    "revogação do consentimento, quando ele for a base legal.",
  ],
  closing: [
    "Você também pode se opor a um tratamento que descumpra a LGPD e peticionar à ANPD (www.gov.br/anpd).",
    "Como exercer seus direitos: fale com os contatos do item 1 ou peça na recepção. Para sua segurança, confirmaremos sua identidade (documento com foto e CPF) ou a do seu representante legal (com documento que comprove a representação) antes de entregar dados. A confirmação de existência ou o acesso em formato simplificado são fornecidos imediatamente quando possível; a declaração completa, em até 15 dias contados do pedido (art. 19 da LGPD). Todo acesso, cópia ou impressão do prontuário fica registrado na trilha de auditoria.",
  ],
};

const CHILDREN_SECTION: PrivacyNoticeSection = {
  id: "menores",
  title: "12. Crianças e adolescentes",
  paragraphs: [
    "Dados de menores de 18 anos são tratados no seu melhor interesse (art. 14 da LGPD). O cadastro inclui o responsável legal, que exerce os direitos acima em nome do menor e assina os termos de consentimento quando necessário.",
  ],
};

const CHANGES_SECTION: PrivacyNoticeSection = {
  id: "alteracoes",
  title: "13. Alterações deste aviso",
  paragraphs: [
    "Este aviso pode ser atualizado. A versão vigente fica disponível na recepção e nesta página, com a data da última atualização.",
  ],
};

/** The whole notice of `clinic`, ready to render. */
export function buildPrivacyNotice(
  clinic: PrivacyNoticeClinic,
  platformName: string,
): PrivacyNotice {
  const contact = privacyNoticeContact(clinic);
  const place = clinic.city.length > 0 ? ` · ${clinic.city}` : "";
  return {
    title: `Aviso de Privacidade para Pacientes — ${clinic.displayName}`,
    clinicName: clinic.displayName,
    contact,
    sections: [
      whoSection(clinic, platformName, contact),
      DATA_SECTION,
      PURPOSES_SECTION,
      OPTIONAL_USES_SECTION,
      communicationSection(platformName),
      PSYCHOLOGY_SECTION,
      sharingSection(platformName),
      TRANSFER_SECTION,
      RETENTION_SECTION,
      SECURITY_SECTION,
      RIGHTS_SECTION,
      CHILDREN_SECTION,
      CHANGES_SECTION,
    ],
    footer: `${clinic.displayName}${place} · ${PRIVACY_NOTICE_VERSION_LABEL} · Última atualização: ${PRIVACY_NOTICE_UPDATED_AT_LABEL}`,
  };
}

/** All the notice's text in reading order (tests, and a search for leftover blanks). */
export function privacyNoticeText(notice: PrivacyNotice): string {
  const parts: string[] = [notice.title];
  for (const section of notice.sections) {
    parts.push(section.title, ...section.paragraphs, ...(section.items ?? []));
    if (section.table !== undefined) {
      parts.push(...section.table.head, ...section.table.rows.flat());
    }
    parts.push(...(section.closing ?? []));
  }
  parts.push(notice.footer);
  return parts.join("\n");
}
