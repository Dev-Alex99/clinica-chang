import type { ClinicalTemplateCategory } from "@/db/schema/enums";
import type { TemplateDomain } from "@/lib/templates/template-content";

/**
 * What the "Modelos" page says about templates, so a professional who never used one learns
 * what each section is for and where the consult offers it (ticket 07/02). Examples are titles
 * only: no clinical content until the clinic validates sample templates.
 */

export interface TemplateCategoryGuide {
  /** One line: what the section holds and where the consult uses it. Always shown. */
  readonly summary: string;
  /** An example of a template of this section, shown while the section is empty. */
  readonly example: string;
  /** How the first template of this section is created, shown while the section is empty. */
  readonly howToCreate: string;
}

export const TEMPLATE_CATEGORY_GUIDES: Readonly<
  Record<ClinicalTemplateCategory, TemplateCategoryGuide>
> = {
  PRESCRIPTION: {
    summary:
      "Receitas com vários medicamentos, aplicadas de uma vez. Na consulta, ficam em Novo documento › Receituário médico, em “Modelos favoritos”.",
    example: "Ex.: um kit “Rinite alérgica” com os medicamentos que você sempre receita juntos.",
    howToCreate: "Para criar um kit, monte a receita na consulta e use “Salvar como modelo”.",
  },
  PRESCRIPTION_ITEM: {
    summary:
      "A posologia que você costuma usar para um medicamento. Na receita, ao escolher o medicamento, o favorito já preenche dose, frequência e instruções.",
    example: "Ex.: a dose e a frequência que você sempre usa para um analgésico.",
    howToCreate:
      "Crie aqui com “Novo medicamento favorito” ou, na receita, use a estrela “Salvar como favorito”.",
  },
  EXAM_REQUEST: {
    summary:
      "Listas de exames que você pede juntos. Na consulta, ficam em Novo documento › Solicitação de exames, em “Modelos favoritos”.",
    example: "Ex.: “Check-up anual” com os exames de rotina.",
    howToCreate:
      "Crie aqui com “Novo pedido de exame” ou, na consulta, monte o pedido e use “Salvar como modelo”.",
  },
  MEDICAL_CERTIFICATE: {
    summary:
      "Textos de atestado que se repetem. Na consulta, ficam em Novo documento › Atestado médico, em “Modelos favoritos”.",
    example: "Ex.: “Comparecimento à consulta”, com o texto que você sempre escreve.",
    howToCreate:
      "Crie aqui com “Novo atestado” ou, na consulta, escreva o atestado e use “Salvar como modelo”.",
  },
  ULTRASOUND_REPORT: {
    summary:
      "Achados e impressão que você repete num laudo. Na consulta, ficam no laudo de ultrassonografia, em “Meus modelos deste exame”.",
    example: "Ex.: “Abdome total sem alterações”, com os achados de um exame normal.",
    howToCreate:
      "Crie aqui com “Novo laudo de ultrassonografia” ou, no laudo, use “Salvar como meu modelo”.",
  },
  SOAP_SNIPPET: {
    summary:
      "Frases prontas para a evolução. Na evolução, digite um ponto e o atalho e aperte Tab (.normal e Tab, por exemplo), ou use Ctrl+Espaço para escolher na lista.",
    example: "Ex.: “Exame físico normal”, com o atalho normal.",
    howToCreate:
      "Crie aqui com “Novo trecho SOAP” ou, na evolução, selecione um texto e use “Salvar seleção”.",
  },
  PSYCHOLOGY_SESSION: {
    summary:
      "Campos do registro da sessão já preenchidos. Na sessão, escolha o modelo e use “Aplicar modelo”.",
    example: "Ex.: “Primeira sessão”, com os tópicos que você sempre registra no acolhimento.",
    howToCreate: "Crie aqui com “Novo modelo de sessão”.",
  },
};

export interface TemplatesIntro {
  /** What templates are and how they are created. */
  readonly description: string;
  /** The patient-data rule, said as what to do. */
  readonly privacyNote: string;
}

/** The page's opening lines for the professional's domain; `null` is an ADMIN without council. */
export function templatesIntroOf(domain: TemplateDomain | null): TemplatesIntro {
  switch (domain) {
    case "MEDICAL":
      return {
        description:
          "Textos e receitas que você reutiliza para escrever menos durante o atendimento. Crie um aqui com os botões “Novo…” ou salve na consulta o que você acabou de escrever.",
        privacyNote:
          "Mantenha os modelos genéricos: os dados de cada paciente você completa na consulta.",
      };
    case "PSYCHOLOGY":
      return {
        description:
          "Textos que você reutiliza para escrever menos no registro da sessão. Crie um aqui com “Novo modelo de sessão”.",
        privacyNote:
          "Mantenha os modelos genéricos: os dados de cada paciente você completa na sessão.",
      };
    case null:
      return {
        description:
          "Modelos que os profissionais compartilharam com a clínica. Toda a equipe pode usá-los durante o atendimento.",
        privacyNote:
          "Mantenha os modelos genéricos: os dados de cada paciente são completados no atendimento.",
      };
  }
}
