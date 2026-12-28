/**
 * Platform Terms of Use for clinic staff accounts, in pt-BR, built from
 * docs/legal/termos-de-uso-plataforma.md. Every bracketed blank of the draft is either filled from
 * platform settings or phrased without it: the page never shows a placeholder.
 *
 * Raising `CURRENT_PLATFORM_TERMS_VERSION` requires every active account to review and accept the
 * updated version before continuing to use the platform (docs/legal ticket 6).
 *
 * Client-safe: no server dependencies.
 */
export const CURRENT_PLATFORM_TERMS_VERSION = "0.1-2026-12-28";
export const PLATFORM_TERMS_VERSION_LABEL = "Versão 0.1";
export const PLATFORM_TERMS_UPDATED_AT_LABEL = "28/12/2026";
export const PLATFORM_TERMS_DRAFT_NOTICE =
  "Minuta técnica (versão 0.1) aguardando revisão jurídica final.";
export const PLATFORM_TERMS_ACCEPTANCE_LABEL = "Li e concordo com os Termos de Uso da Plataforma";

export interface PlatformTermsSection {
  readonly id: string;
  readonly title: string;
  readonly paragraphs: readonly string[];
  readonly items?: readonly string[];
  readonly closing?: readonly string[];
}

export interface PlatformTerms {
  readonly version: string;
  readonly versionLabel: string;
  readonly updatedAtLabel: string;
  readonly draftNotice: string;
  readonly title: string;
  readonly intro: readonly string[];
  readonly sections: readonly PlatformTermsSection[];
  readonly footer: string;
}

/** Builds the Platform Terms of Use ready to render for `platformName` and `privacyEmail`. */
export function buildPlatformTerms(platformName: string, privacyEmail: string): PlatformTerms {
  const sections: readonly PlatformTermsSection[] = [
    {
      id: "papeis",
      title: "1. Papéis",
      paragraphs: [
        `1.1. Cada clínica é a controladora dos dados dos seus pacientes e decide quem tem acesso e com qual perfil. O ${platformName} é operador desses dados (LGPD, art. 5º, VII) e só os trata para prestar o serviço.`,
        "1.2. O Usuário age em nome da clínica em que está trabalhando. Uma mesma conta pode pertencer a várias clínicas; os dados de uma clínica nunca são visíveis a partir de outra, e o Usuário deve conferir a clínica ativa, exibida na tela, antes de registrar qualquer informação.",
      ],
    },
    {
      id: "conta-credenciais",
      title: "2. Conta e credenciais",
      paragraphs: [
        "2.1. A conta é pessoal e intransferível, identificada pelo e-mail do Usuário. É proibido compartilhar senha, código de verificação ou sessão aberta, inclusive com colegas da mesma clínica.",
        "2.2. A senha deve ter no mínimo 10 caracteres e não pode ser reutilizada de outros serviços. Uma senha temporária definida pela administração deve ser trocada no primeiro acesso.",
        "2.3. A verificação em duas etapas (aplicativo autenticador) é obrigatória para os perfis de Administração, Medicina e Psicologia e recomendada para os demais. Os códigos de recuperação devem ser guardados em local seguro.",
        "2.4. A sessão é bloqueada por inatividade e encerrada após o limite de tempo da jornada. O Usuário deve bloquear ou sair da Plataforma ao se afastar do computador, especialmente em terminais compartilhados da recepção.",
        `2.5. O Usuário deve comunicar imediatamente à administração da clínica e ao ${platformName} (${privacyEmail}) a perda do celular com o autenticador, suspeita de uso indevido da conta ou qualquer incidente de segurança.`,
      ],
    },
    {
      id: "acesso-dados",
      title: "3. Acesso aos dados: só o necessário",
      paragraphs: [
        "3.1. O acesso é limitado pelo perfil atribuído pela clínica (princípio da necessidade, LGPD art. 6º, III). Por exemplo: a recepção vê cadastro, agenda e fila, mas não evoluções, diagnósticos, laudos ou notas de psicologia; a Administração sem perfil clínico não lê conteúdo clínico.",
        "3.2. O Usuário só pode acessar o prontuário de pacientes sob seu cuidado ou quando houver motivo profissional legítimo. Ao abrir um prontuário fora do atendimento, a Plataforma pede o motivo.",
        "3.3. Psicologia. O registro documental das sessões de psicologia é acessível apenas ao(à) psicólogo(a) responsável, com registro ativo no CRP, nos termos da Resolução CFP nº 01/2009. Nenhum outro perfil pode tentar obter esse conteúdo, nem pedir ao(à) psicólogo(a) que o exporte fora das hipóteses previstas pelo CFP.",
        "3.4. Todos os acessos e alterações a dados clínicos e cadastrais — inclusive leituras, impressões e exportações — ficam registrados (usuário, perfil, data e hora, IP, ação e registro acessado). A clínica pode consultar esse registro, e ele pode ser usado para apurar uso indevido.",
      ],
    },
    {
      id: "sigilo-uso-proibido",
      title: "4. Sigilo e uso proibido",
      paragraphs: ["O Usuário se compromete a:"],
      items: [
        "manter sigilo profissional sobre tudo o que acessar (Código de Ética Médica, Código de Ética do Psicólogo, Código Penal art. 154 e LGPD), inclusive após deixar a clínica;",
        "não copiar, fotografar, imprimir, exportar ou enviar dados de pacientes para fora da Plataforma, exceto quando necessário ao atendimento (por exemplo, entregar ao paciente um documento emitido) ou quando determinado pela clínica;",
        "não guardar dados de pacientes em dispositivos pessoais, e-mail pessoal, aplicativos de mensagem não autorizados pela clínica ou serviços de nuvem;",
        "enviar links de pré-cadastro, termos e documentos somente ao telefone do próprio paciente ou do seu responsável;",
        "não inserir dados de pacientes em ferramentas de inteligência artificial ou tradutores externos;",
        `não tentar acessar áreas ou dados para os quais não tem permissão, contornar controles de segurança, testar vulnerabilidades sem autorização escrita do ${platformName} ou usar a Plataforma para fins ilícitos.`,
      ],
    },
    {
      id: "registros-clinicos",
      title: "5. Registros clínicos e documentos",
      paragraphs: [
        "5.1. O conteúdo clínico (anamnese, evolução, diagnósticos, prescrições, atestados, laudos) é de responsabilidade exclusiva do profissional que o registra. A Plataforma oferece verificações de apoio (por exemplo, alertas de alergia e regras de receitas de controle especial), mas não substitui o julgamento clínico nem a verificação das normas vigentes pelo profissional.",
        "5.2. Ao assinar (finalizar) um registro na Plataforma, ele se torna imutável: correções só podem ser feitas por adendo, que fica registrado junto ao original.",
        "5.3. A finalização de registros na Plataforma não equivale a assinatura digital com certificado ICP-Brasil. Documentos que exijam assinatura qualificada ou manuscrita (por exemplo, receituários de controle especial) devem ser impressos e assinados conforme a norma aplicável.",
        "5.4. Recursos opcionais que dependem de terceiros (por exemplo, ditado por voz do navegador, que envia o áudio ao fornecedor do navegador) só podem ser usados se a clínica os tiver habilitado formalmente.",
      ],
    },
    {
      id: "dados-usuarios",
      title: "6. Dados pessoais dos Usuários",
      paragraphs: [
        `6.1. Para operar a conta, o ${platformName} e a clínica tratam dados do Usuário: nome, e-mail, perfil, registro profissional (CRM/CRP, UF, RQE, CBO, CNS), segredo de verificação em duas etapas (guardado criptografado), sessões, dispositivos lembrados (apenas tipo de navegador e sistema), endereço IP, registro de aceitação destes Termos e o registro das ações na Plataforma.`,
        `6.2. Bases legais: execução do contrato de trabalho ou prestação de serviços com a clínica e do contrato da clínica com o ${platformName} (LGPD, art. 7º, V), cumprimento de obrigação legal e regulatória — como a trilha de auditoria do prontuário (art. 7º, II) — e legítimo interesse na segurança da Plataforma (art. 7º, IX).`,
        "6.3. Os registros de auditoria são guardados pelo mesmo prazo do prontuário a que se referem, porque fazem parte da sua prova de integridade. Os demais dados da conta são guardados enquanto o Usuário tiver acesso e pelo prazo exigido em lei (como o mínimo de 6 meses para registros de acesso, nos termos do art. 15 do Marco Civil da Internet).",
        `6.4. Direitos do Usuário como titular: pelo e-mail ${privacyEmail} ou pela administração da clínica.`,
      ],
    },
    {
      id: "disponibilidade-suporte",
      title: "7. Disponibilidade e suporte",
      paragraphs: [
        `7.1. O ${platformName} se esforça para manter a Plataforma disponível, mas podem ocorrer interrupções para manutenção, atualizações ou por falhas de terceiros (hospedagem, internet). A clínica deve manter um procedimento de contingência (por exemplo, formulários em papel) para atender pacientes durante indisponibilidades.`,
        `7.2. Suporte: pelo e-mail ${privacyEmail} ou pela administração da clínica. A equipe do ${platformName} nunca pede a senha ou o código de verificação do Usuário.`,
      ],
    },
    {
      id: "suspensao-encerramento",
      title: "8. Suspensão e encerramento",
      paragraphs: [
        `8.1. A clínica pode retirar o acesso do Usuário a qualquer momento (por exemplo, no desligamento). O ${platformName} pode suspender uma conta em caso de suspeita de uso indevido ou violação destes Termos, comunicando a clínica.`,
        "8.2. O encerramento do acesso não apaga os registros clínicos feitos pelo Usuário, que pertencem ao prontuário dos pacientes e devem ser guardados pelo prazo legal.",
      ],
    },
    {
      id: "propriedade-intelectual",
      title: "9. Propriedade intelectual",
      paragraphs: [
        `O software, a marca e a documentação do ${platformName} pertencem aos titulares da Plataforma. O Usuário recebe apenas o direito de uso enquanto tiver acesso concedido pela clínica. Os dados dos pacientes pertencem ao âmbito da clínica (controladora) e dos titulares, não ao ${platformName}.`,
      ],
    },
    {
      id: "responsabilidade",
      title: "10. Responsabilidade",
      paragraphs: [
        "10.1. O Usuário responde pelo uso que fizer da sua conta e pelas violações destes Termos, sem prejuízo das responsabilidades ética, civil, penal e trabalhista perante a clínica e os conselhos profissionais.",
        "10.2. A responsabilidade da Plataforma e de cada clínica observa o contrato firmado entre elas, a LGPD (art. 42) e a legislação brasileira aplicável.",
      ],
    },
    {
      id: "alteracoes",
      title: "11. Alterações",
      paragraphs: [
        `O ${platformName} pode atualizar estes Termos. Mudanças relevantes serão avisadas na própria Plataforma, e o Usuário deverá aceitar a nova versão para continuar o uso.`,
      ],
    },
    {
      id: "lei-foro",
      title: "12. Lei e foro",
      paragraphs: [
        "Estes Termos são regidos pela lei brasileira. Fica eleito o foro da Comarca de Salvador/BA, salvo disposição legal em contrário.",
      ],
    },
  ];

  return {
    version: CURRENT_PLATFORM_TERMS_VERSION,
    versionLabel: PLATFORM_TERMS_VERSION_LABEL,
    updatedAtLabel: PLATFORM_TERMS_UPDATED_AT_LABEL,
    draftNotice: PLATFORM_TERMS_DRAFT_NOTICE,
    title: `Termos de Uso da Plataforma ${platformName}`,
    intro: [
      `Estes Termos regem o uso da plataforma ${platformName} ("Plataforma") pelas pessoas a quem uma clínica cliente concedeu acesso ("Usuário"): secretárias e recepcionistas, médicos(as), psicólogos(as) e administradores(as) da clínica.`,
      `A relação comercial entre o ${platformName} e cada clínica é regida pelo Contrato de Prestação de Serviços e pelo Contrato de Operador de Dados (DPA). Estes Termos tratam do uso individual da conta. Ao aceitar estes Termos, a Plataforma registra a versão aceita, a data e a hora da aceitação.`,
    ],
    sections,
    footer: `${platformName} · ${PLATFORM_TERMS_VERSION_LABEL} (${CURRENT_PLATFORM_TERMS_VERSION}) · Atualizado em ${PLATFORM_TERMS_UPDATED_AT_LABEL} · Contato de privacidade: ${privacyEmail}`,
  };
}

/** All the terms' text in reading order (for tests verifying no leftover draft placeholders). */
export function platformTermsText(terms: PlatformTerms): string {
  const parts: string[] = [terms.title, terms.draftNotice, ...terms.intro];
  for (const section of terms.sections) {
    parts.push(
      section.title,
      ...section.paragraphs,
      ...(section.items ?? []),
      ...(section.closing ?? []),
    );
  }
  parts.push(terms.footer);
  return parts.join("\n");
}
