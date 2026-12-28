/** The sections of Administração, each at its own URL (spec 05, ticket 13). */
export type AdminSectionKey = "overview" | "team" | "clinic" | "rooms" | "audit" | "privacy";

export interface AdminSection {
  readonly href: string;
  /** The page's h1 and its label in the section navigation. */
  readonly title: string;
  readonly description: string;
}

export const ADMIN_SECTION: Readonly<Record<AdminSectionKey, AdminSection>> = {
  overview: {
    href: "/admin",
    title: "Visão geral",
    description: "Movimento do dia e resumo operacional por profissional.",
  },
  team: {
    href: "/admin/equipe",
    title: "Equipe e convites",
    description: "Quem acessa a clínica, com que perfil, e os convites ainda não aceitos.",
  },
  clinic: {
    href: "/admin/clinica",
    title: "Clínica",
    description: "Dados impressos nos documentos e ajustes do atendimento.",
  },
  rooms: {
    href: "/admin/consultorios",
    title: "Consultórios e especialidades",
    description: "Salas de atendimento e especialidades oferecidas pela clínica.",
  },
  audit: {
    href: "/admin/auditoria",
    title: "Registro de atividades",
    description: "Quem fez o quê e quando na clínica, para auditoria.",
  },
  privacy: {
    href: "/admin/privacidade",
    title: "Privacidade",
    description: "Solicitações de titulares (LGPD, Art. 18) e prazos de resposta.",
  },
};

/** The navigation order. */
export const ADMIN_SECTION_ORDER: readonly AdminSectionKey[] = [
  "overview",
  "team",
  "clinic",
  "rooms",
  "audit",
  "privacy",
];
