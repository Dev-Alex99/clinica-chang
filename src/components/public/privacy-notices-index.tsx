export interface PrivacyNoticesIndexProps {
  /** `getPlatformName()`, read on the server. */
  readonly platformName: string;
  /** `getPlatformPrivacyEmail()`: the platform's own privacy contact, as operator. */
  readonly contactEmail: string;
}

const LINK_CLASS =
  "font-medium text-primary-700 underline underline-offset-2 hover:text-primary-800";

/**
 * The `/privacidade` page, linked from the login, which has no clinic yet. It names no clinic:
 * listing them would publish the platform's customer list. Each clinic hands its patients the
 * link to its own notice (`/privacidade/<slug>`), on its pre-cadastro link and on its documents.
 */
export function PrivacyNoticesIndex({ platformName, contactEmail }: PrivacyNoticesIndexProps) {
  return (
    <section className="flex flex-col gap-4 rounded-lg border border-neutral-200 bg-white px-5 py-6 sm:p-8">
      <h1 className="text-2xl font-semibold text-neutral-900">Avisos de Privacidade</h1>
      <p className="text-base text-neutral-700">
        Cada clínica que usa o {platformName} é a controladora dos dados dos seus pacientes e
        publica o seu próprio Aviso de Privacidade, que explica quais dados trata, para quê e como
        exercer os seus direitos (LGPD).
      </p>
      <p className="text-base text-neutral-700">
        O link para o aviso da sua clínica é informado pela própria clínica: ele aparece no rodapé
        do link de pré-cadastro e nos documentos emitidos (receitas, atestados, pedidos de exame).
        Se não o encontrar, peça-o à recepção da clínica.
      </p>
      <h2 className="text-lg font-semibold text-neutral-900">O papel do {platformName}</h2>
      <p className="text-base text-neutral-700">
        O {platformName} é a plataforma de gestão clínica e prontuário eletrônico que as clínicas
        contratam. Atua como operador: trata os dados apenas para prestar o serviço à clínica e
        segundo as instruções dela, sem usá-los para fins próprios. Pedidos sobre os seus dados
        (acesso, correção, cópia do prontuário) devem ser feitos à clínica onde você é atendido.
      </p>
      <p className="text-base text-neutral-700">
        Dúvidas sobre o tratamento feito pelo {platformName} como operador:{" "}
        <a href={`mailto:${contactEmail}`} className={LINK_CLASS}>
          {contactEmail}
        </a>
        .
      </p>
    </section>
  );
}
