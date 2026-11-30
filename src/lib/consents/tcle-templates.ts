export const CONSENT_TEMPLATE_KEYS = [
  "ALERGOLOGIA_PRICK_TEST",
  "ALERGOLOGIA_IMUNOTERAPIA",
  "ULTRASSONOGRAFIA_EXAME",
  "CLINICA_GERAL_PROCEDIMENTO",
  "PSICOLOGIA_CONTRATO_SIGILO",
] as const;

export type ConsentTemplateKey = (typeof CONSENT_TEMPLATE_KEYS)[number];

export const PSYCHOLOGY_CONSENT_TEMPLATE_KEY = "PSICOLOGIA_CONTRATO_SIGILO" as const;

export type ConsentTemplateDomain = "MEDICAL" | "PSYCHOLOGY";

export interface TcleTemplate {
  readonly key: ConsentTemplateKey;
  readonly title: string;
  readonly specialtyLabelPt: string;
  readonly domain: ConsentTemplateDomain;
  readonly summaryPt: string;
  readonly bodyText: string;
}

export function isPsychologyConsentTemplateKey(templateKey: string): boolean {
  return templateKey === PSYCHOLOGY_CONSENT_TEMPLATE_KEY;
}

export const TCLE_TEMPLATES: readonly TcleTemplate[] = [
  {
    key: "ALERGOLOGIA_PRICK_TEST",
    title: "Termo de Consentimento para Teste Cutâneo de Leitura Imediata (Prick Test)",
    specialtyLabelPt: "Alergologia e Imunologia",
    domain: "MEDICAL",
    summaryPt:
      "Esclarece finalidade, preparo (suspensão de anti-histamínicos), técnica de puntura e riscos de reações locais ou sistêmicas do Prick Test.",
    bodyText: [
      "1. FINALIDADE E DESCRIÇÃO DO PROCEDIMENTO",
      "O Teste Cutâneo de Leitura Imediata (Prick Test) é um exame diagnóstico amplamente utilizado em Alergologia e Imunologia para investigar sensibilização mediada por imunoglobulina E (IgE) a alérgenos inalantes (como ácaros, fungos, pólens, epitélios de animais), alimentos, látex ou outros extratos padronizados. Consiste na aplicação de gotas de extratos alergênicos sobre a pele íntegra (habitualmente na face anterior do antebraço ou dorso), seguida de leve puntura superficial com puntor descartável, além dos controles positivo (histamina) e negativo (solução salina). A leitura é realizada após aproximadamente 15 a 20 minutos.",
      "",
      "2. PREPARO E CONTRAINDICAÇÕES",
      "Declaro ter sido orientado(a) sobre a necessidade de suspender medicamentos anti-histamínicos e outras medicações interferentes pelo período orientado pelo médico assistente, bem como informar previamente casos de gravidez, asma não controlada, uso de betabloqueadores, dermografismo acentuado ou lesões cutâneas ativas no local do teste.",
      "",
      "3. RISCOS E EVENTOS ADVERSOS POSSÍVEIS",
      "As reações mais frequentes são locais e transitórias, incluindo prurido (coceira), eritema (vermelhidão) e pápula no local da puntura, que geralmente regridem em poucas horas. Embora raro, existe o risco de reação alérgica sistêmica (como urticária generalizada, broncoespasmo, angioedema ou anafilaxia). A clínica dispõe de estrutura, medicações de emergência e equipe médica capacitada para atendimento imediato caso ocorra qualquer intercorrência.",
      "",
      "4. BENEFÍCIOS, ALTERNATIVAS E DIREITO DE REVOGAÇÃO",
      "O exame auxilia o médico no diagnóstico preciso das doenças alérgicas e na definição da conduta terapêutica adequada. Como alternativa diagnóstica, podem ser realizados exames laboratoriais de dosagem de IgE específica no sangue, conforme avaliação médica. Estou ciente de que posso esclarecer todas as minhas dúvidas antes do procedimento e revogar este consentimento a qualquer momento, sem prejuízo do meu acompanhamento clínico.",
      "",
      "5. DECLARAÇÃO DE CONSENTIMENTO",
      "Declaro que li, compreendi e tive oportunidade de esclarecer todas as dúvidas acerca do Teste Cutâneo de Leitura Imediata (Prick Test), consentindo livremente com a sua realização e com o registro das informações em meu prontuário eletrônico, conforme a Resolução CFM nº 2.217/2018 (Código de Ética Médica) e a Lei Geral de Proteção de Dados (LGPD - Lei nº 13.709/2018).",
    ].join("\n"),
  },
  {
    key: "ALERGOLOGIA_IMUNOTERAPIA",
    title: "Termo de Consentimento para Imunoterapia Alérgeno-Específica (Vacinas para Alergia)",
    specialtyLabelPt: "Alergologia e Imunologia",
    domain: "MEDICAL",
    summaryPt:
      "Detalha esquema de indução e manutenção, período de observação pós-aplicação, sinais de reação adversa e adesão ao tratamento.",
    bodyText: [
      "1. FINALIDADE E NATUREZA DO TRATAMENTO",
      "A Imunoterapia Alérgeno-Específica (vacina para alergia) é um tratamento médico individualizado que tem por objetivo induzir tolerância imunológica progressiva aos alérgenos clinicamente relevantes identificados na investigação alergológica (como rinite alérgica, conjuntivite alérgica, asma alérgica ou alergia a venenos de insetos). O tratamento pode ser administrado por via subcutânea (SCIT) ou sublingual (SLIT), dividido em fase de indução e fase de manutenção, com duração habitual de 3 (três) a 5 (cinco) anos.",
      "",
      "2. PROTOCOLO DE SEGURANÇA E PERÍODO DE OBSERVAÇÃO",
      "Nos casos de imunoterapia subcutânea, a aplicação deve ser realizada exclusivamente em ambiente médico equipado para atendimento de emergências alérgicas, sendo obrigatória a permanência na clínica por no mínimo 30 (trinta) minutos após cada dose para observação clínica. Comprometo-me a informar antes de cada aplicação a presença de febre, infecções agudas, crise de asma, uso recente de novos medicamentos (especialmente betabloqueadores ou inibidores da ECA), gestação ou reações ocorridas após a dose anterior.",
      "",
      "3. RISCOS E REAÇÕES ADVERSAS",
      "Podem ocorrer reações locais (dor, eritema, calor, prurido ou edema no local da aplicação, ou desconforto oral leve na via sublingual) que habitualmente são autolimitadas. Existe, ainda, risco incomum de reações sistêmicas, incluindo urticária, rinite aguda, chiado no peito, queda de pressão arterial ou anafilaxia, motivo pelo qual o respeito ao intervalo entre doses e ao tempo de observação é indispensável.",
      "",
      "4. COMPROMISSO DE ADESÃO E ALTERNATIVAS TERAPÊUTICAS",
      "Estou ciente de que a eficácia da imunoterapia depende da regularidade nas aplicações e revisões médicas periódicas, não garantindo eliminação absoluta dos sintomas em todos os casos. Como alternativas, existem medidas de controle ambiental e tratamento farmacológico contínuo ou de alívio. Posso interromper o tratamento a qualquer tempo, comunicando o médico assistente.",
      "",
      "5. DECLARAÇÃO DE CONSENTIMENTO",
      "Declaro ter recebido informações claras sobre indicações, benefícios, duração, custos, cuidados e riscos da Imunoterapia Alérgeno-Específica, consentindo livremente com o início e seguimento do tratamento, nos termos das diretrizes da Associação Brasileira de Alergia e Imunologia (ASBAI), do Código de Ética Médica e da LGPD (Lei nº 13.709/2018).",
    ].join("\n"),
  },
  {
    key: "ULTRASSONOGRAFIA_EXAME",
    title: "Termo de Ciência e Consentimento para Exame de Ultrassonografia",
    specialtyLabelPt: "Ultrassonografia Diagnóstica",
    domain: "MEDICAL",
    summaryPt:
      "Informa caráter complementar do exame, uso de gel condutor/transdutor adequado, limitações técnicas e sigilo do laudo (CBR).",
    bodyText: [
      "1. NATUREZA E FINALIDADE DO EXAME",
      "A Ultrassonografia é um exame diagnóstico por imagem não invasivo que utiliza ondas sonoras de alta frequência (sem radiação ionizante) para avaliação anatômica e funcional de órgãos e estruturas internas. O exame é realizado por médico habilitado utilizando gel condutor hipoalergênico sobre a pele e transdutor apropriado à região estudada (podendo incluir via intracavitária, como transvaginal ou transretal, quando especificamente solicitada e autorizada).",
      "",
      "2. PREPARO E LIMITAÇÕES TÉCNICAS",
      "Estou ciente de que a qualidade das imagens pode ser influenciada por fatores técnicos e individuais, tais como biotipo corporal, interposição gasosa intestinal, cicatrizes cirúrgicas, movimentação ou cumprimento parcial do preparo prévio (jejum ou repleção vesical). Compreendo que a ultrassonografia é método complementar de diagnóstico e não substitui a avaliação clínica completa, devendo o laudo ser interpretado pelo médico solicitante em correlação com a história clínica e demais exames, conforme recomendações do Colégio Brasileiro de Radiologia (CBR).",
      "",
      "3. SEGURANÇA, CONFORTO E ACOMPANHAMENTO",
      "O exame é considerado seguro e geralmente indolor, podendo causar apenas leve desconforto devido à pressão do transdutor ou à bexiga cheia. Caso haja necessidade de exame intracavitário, o transdutor será protegido com revestimento descartável estéril e lubrificante apropriado, sendo assegurado o direito à presença de acompanhante ou profissional auxiliar durante o procedimento, além da possibilidade de interromper o exame a qualquer momento em caso de desconforto.",
      "",
      "4. PRIVACIDADE E PROTEÇÃO DE DADOS",
      "Autorizo o registro das imagens e a emissão do laudo em prontuário eletrônico da clínica, com estrita observância ao sigilo médico e à Lei Geral de Proteção de Dados (LGPD - Lei nº 13.709/2018).",
      "",
      "5. DECLARAÇÃO DE CIÊNCIA E CONSENTIMENTO",
      "Declaro que compreendi as orientações acima, tive oportunidade de esclarecer dúvidas com o profissional responsável e autorizo livremente a realização do exame de ultrassonografia.",
    ].join("\n"),
  },
  {
    key: "CLINICA_GERAL_PROCEDIMENTO",
    title: "Termo de Consentimento Livre e Esclarecido para Procedimento Ambulatorial",
    specialtyLabelPt: "Clínica Geral / Procedimentos",
    domain: "MEDICAL",
    summaryPt:
      "Consentimento informado para pequenos procedimentos ambulatoriais (curativos, suturas, infiltrações, lavagem auricular, exéreses simples).",
    bodyText: [
      "1. IDENTIFICAÇÃO E FINALIDADE DO PROCEDIMENTO",
      "Declaro ter sido esclarecido(a) pelo médico assistente sobre a indicação, os objetivos, as etapas técnicas e os resultados esperados do procedimento ambulatorial proposto, bem como sobre a eventual necessidade de anestesia local, antissepsia rigorosa e cuidados posteriores em domicílio.",
      "",
      "2. RISCOS, COMPLICAÇÕES E INTERCORRÊNCIAS POSSÍVEIS",
      "Fui informado(a) de que, mesmo executado dentro da melhor técnica médica, todo procedimento ambulatorial envolve riscos inerentes, tais como dor local, sangramento discreto, hematoma, reação alérgica a antissépticos, curativos ou anestésico local, infecção secundária, deiscência ou alteração cicatricial (hipertrofia, queloide ou discromia), além de possível necessidade de reavaliação ou procedimento complementar. Informei fielmente meu histórico de alergias, doenças crônicas, distúrbios de coagulação e medicamentos em uso.",
      "",
      "3. CUIDADOS PÓS-PROCEDIMENTO E SINAIS DE ALERTA",
      "Comprometo-me a seguir integralmente as orientações médicas de higiene, uso de medicações prescritas, repouso relativo e retorno para revisão ou retirada de pontos. Estou ciente de que devo procurar avaliação médica imediata diante de sinais de alerta como febre, sangramento persistente, dor intensa progressiva, vermelhidão crescente ou secreção purulenta no local.",
      "",
      "4. ALTERNATIVAS E AUTONOMIA DO PACIENTE",
      "Fui informado(a) sobre as alternativas terapêuticas disponíveis e sobre as possíveis consequências da não realização do procedimento. Reconheço que a medicina não é uma ciência exata e que não há garantia absoluta de resultado estético ou funcional específico. Posso revogar este consentimento a qualquer momento antes do início do ato médico.",
      "",
      "5. DECLARAÇÃO DE CONSENTIMENTO",
      "Declaro que todas as minhas dúvidas foram respondidas de forma compreensível e que consinto livre e esclarecidamente com a realização do procedimento ambulatorial proposto e seu registro em prontuário eletrônico, em conformidade com o Código de Ética Médica (Resolução CFM nº 2.217/2018) e a LGPD (Lei nº 13.709/2018).",
    ].join("\n"),
  },
  {
    key: "PSICOLOGIA_CONTRATO_SIGILO",
    title: "Termo de Ciência do Contrato Terapêutico e Sigilo Profissional (CFP)",
    specialtyLabelPt: "Psicologia Clínica",
    domain: "PSYCHOLOGY",
    summaryPt:
      "Formaliza o contrato terapêutico, sigilo profissional estrito (CFP), isolamento do prontuário psicológico e regras de sessões e faltas.",
    bodyText: [
      "1. NATUREZA DO ACOMPANHAMENTO PSICOLÓGICO",
      "O atendimento psicológico tem por objetivo oferecer escuta clínica qualificada, avaliação e intervenção psicoterapêutica voltadas à promoção da saúde mental, autoconhecimento e enfrentamento de demandas emocionais, comportamentais ou relacionais. As sessões possuem duração aproximada de 50 (cinquenta) minutos, em frequência combinada entre paciente e psicólogo(a) responsável.",
      "",
      "2. SIGILO PROFISSIONAL E ISOLAMENTO DE PRONTUÁRIO (CFP)",
      "Nos termos do Código de Ética Profissional do Psicólogo (Resolução CFP nº 010/2005) e da Resolução CFP nº 01/2009, todas as informações compartilhadas em sessão são protegidas por sigilo profissional estrito. Os registros psicológicos desta clínica são armazenados em módulo segregado e criptografado, de acesso exclusivo ao(à) psicólogo(a) responsável com registro ativo no CRP, sendo estritamente vedado o acesso por médicos, recepção ou administração. A quebra de sigilo somente poderá ocorrer nas hipóteses legais e éticas excepcionais previstas pelo CFP (como risco iminente à vida ou integridade física do paciente ou de terceiros, ou determinação legal aplicável), sempre limitada ao estritamente necessário.",
      "",
      "3. COMBINAÇÕES DE AGENDAMENTO, FALTAS E REMARCAÇÕES",
      "Estou ciente de que a pontualidade e a regularidade são essenciais para a continuidade do processo psicoterapêutico. Eventuais solicitações de remarcação ou cancelamento devem ser comunicadas à clínica com antecedência mínima de 24 (vinte e quatro) horas. Atrasos do paciente não prorrogam o horário de término da sessão, e faltas não avisadas poderão seguir a política de cobrança previamente informada pela clínica.",
      "",
      "4. EMERGÊNCIAS E LIMITES DE CONTATO ENTRE SESSÕES",
      "Compreendo que o acompanhamento ambulatorial não substitui serviços de urgência ou emergência psiquiátrica 24 horas. Em situações de crise aguda ou risco iminente fora do horário de sessão, devo procurar imediatamente um serviço de emergência médica/psiquiátrica (UPA, Pronto-Socorro, SAMU 192 ou CVV 188). Contatos eletrônicos entre sessões destinam-se exclusivamente a questões administrativas de agenda.",
      "",
      "5. DOCUMENTOS PSICOLÓGICOS, PROTEÇÃO DE DADOS E AUTONOMIA",
      "Declarações de comparecimento, atestados ou relatórios psicológicos serão emitidos exclusivamente conforme a Resolução CFP nº 06/2019, preservando o sigilo clínico. Os dados cadastrais e registros obedecem à LGPD (Lei nº 13.709/2018). Estou ciente de que tenho plena autonomia para esclarecer dúvidas ou encerrar o acompanhamento psicológico a qualquer momento, preferencialmente com sessão de fechamento.",
    ].join("\n"),
  },
] as const;

export const TCLE_TEMPLATE_BY_KEY: Readonly<Record<ConsentTemplateKey, TcleTemplate>> = {
  ALERGOLOGIA_PRICK_TEST: TCLE_TEMPLATES[0]!,
  ALERGOLOGIA_IMUNOTERAPIA: TCLE_TEMPLATES[1]!,
  ULTRASSONOGRAFIA_EXAME: TCLE_TEMPLATES[2]!,
  CLINICA_GERAL_PROCEDIMENTO: TCLE_TEMPLATES[3]!,
  PSICOLOGIA_CONTRATO_SIGILO: TCLE_TEMPLATES[4]!,
};

export function getTcleTemplate(key: ConsentTemplateKey): TcleTemplate {
  return TCLE_TEMPLATE_BY_KEY[key];
}
