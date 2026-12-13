import { combineTourSteps } from "@/components/ui/product-tour-model";
import type { ProductTourStep } from "@/components/ui/product-tour-model";
import type { Role } from "@/lib/auth/roles";
import {
  DocumentsPreview,
  PsychologyPreview,
  SignPreview,
  SoapPreview,
} from "./product-tour-previews";

/*
 * The first-run tour of each profile (spec 07, ticket 03), as data. Targets are real elements of
 * the app: the bar entry from 1024 px and the Menu button below it; a page's own element with the
 * page as `route`. What happens inside an encounter is sketched, never shown with a patient.
 */

const MENU = '[data-tour="menu"]';

/** Below 1024 px the bar entry gives way to the Menu button, and the step says so. */
const MENU_NOTE: Readonly<Record<string, string>> = { [MENU]: "Acesse no menu ☰." };

function navEntry(label: string): Pick<ProductTourStep, "targets" | "targetNotes"> {
  return { targets: [`[data-nav-label="${label}"]`, MENU], targetNotes: MENU_NOTE };
}

/**
 * The bar entry of a reception section, by its page: the reception's patients read
 * "Pacientes" or, beside a clinician's Meus pacientes, "Cadastro" (09/03).
 */
function navLink(href: string): Pick<ProductTourStep, "targets" | "targetNotes"> {
  return { targets: [`[data-nav-label][href="${href}"]`, MENU], targetNotes: MENU_NOTE };
}

function adminSection(href: string): readonly string[] {
  return [`nav[aria-label="Seções da administração"] a[href="${href}"]`, "#admin-section-select"];
}

const SEARCH: ProductTourStep = {
  id: "patient-search",
  title: "Buscar paciente",
  body: "Encontre qualquer paciente por nome, CPF, CNS ou telefone, de qualquer tela. Atalho: Ctrl+K.",
  targets: ['[data-tour="patient-search"]'],
};

const HOME: ProductTourStep = {
  id: "home",
  title: "Início, o seu dia",
  body: "Sua fila, a agenda e o que está pendente para assinar ou revisar, tudo em uma tela.",
  ...navEntry("Início"),
};

const CALL_NEXT: ProductTourStep = {
  id: "call-next",
  title: "Chamar próximo",
  body: "Chama o próximo paciente da sua fila e avisa na TV da sala de espera. Atalho: Alt+C.",
  targets: ['[data-tour="call-next"]'],
  route: "/atendimento",
};

const MY_PATIENTS: ProductTourStep = {
  id: "my-patients",
  title: "Meus pacientes",
  body: "Quem você atendeu, do mais recente ao mais antigo, com o prontuário a um clique.",
  ...navEntry("Pacientes"),
};

const TEMPLATES: ProductTourStep = {
  id: "templates",
  title: "Modelos",
  body: "Textos prontos para a evolução, a receita e os documentos que você mais repete.",
  ...navEntry("Modelos"),
};

const DOCTOR_STEPS: readonly ProductTourStep[] = [
  HOME,
  CALL_NEXT,
  {
    id: "soap",
    title: "O atendimento",
    body: "Ao chamar, o atendimento abre com o resumo do paciente e a evolução em SOAP. O rascunho se salva sozinho.",
    media: <SoapPreview />,
  },
  {
    id: "documents",
    title: "Receita e documentos",
    body: "Receita, atestado, pedido de exames e laudo saem do próprio atendimento, em PDF com a identidade da clínica.",
    media: <DocumentsPreview />,
  },
  {
    id: "sign",
    title: "Assinar e finalizar",
    body: "Um clique assina o prontuário e encerra o atendimento. Depois de assinado, ele só recebe adendos.",
    media: <SignPreview />,
  },
  MY_PATIENTS,
  TEMPLATES,
  SEARCH,
];

const PSYCHOLOGIST_STEPS: readonly ProductTourStep[] = [
  HOME,
  CALL_NEXT,
  {
    id: "psychology-record",
    title: "Prontuário Psicológico",
    body: "Suas sessões ficam em um prontuário separado, que só você lê. Nem a recepção nem outros profissionais têm acesso.",
    media: <PsychologyPreview />,
  },
  MY_PATIENTS,
  TEMPLATES,
  SEARCH,
];

const SECRETARY_STEPS: readonly ProductTourStep[] = [
  {
    id: "waiting-room",
    title: "Sala de espera",
    body: "Quem chegou, quem foi chamado e quem está em atendimento, atualizado ao vivo.",
    ...navLink("/recepcao"),
    route: "/recepcao",
  },
  {
    id: "check-in",
    title: "Check-in",
    body: "Paciente com horário: faça o check-in pela Agenda. Sem horário: use o check-in avulso e escolha o profissional.",
    targets: ['[data-tour="walk-in-check-in"]'],
    route: "/recepcao",
  },
  {
    id: "agenda",
    title: "Agenda",
    body: "Os horários do dia e da semana de cada profissional, com encaixes e bloqueios.",
    ...navLink("/recepcao/agenda"),
  },
  {
    id: "registration",
    title: "Cadastro de pacientes",
    body: "Busque, cadastre um paciente novo ou envie o link de pré-cadastro para ele preencher no celular.",
    ...navLink("/recepcao/pacientes"),
  },
  {
    id: "cash-desk",
    title: "Caixa",
    body: "Os pagamentos do dia: registre um recebimento e emita o recibo em PDF.",
    ...navEntry("Caixa"),
  },
  {
    id: "tv",
    title: "TVs da sala de espera",
    body: "Vincule a TV da sala com um código; ela passa a mostrar as chamadas da fila.",
    targets: ['[data-tour="tv-pairing"]'],
    route: "/recepcao",
  },
  SEARCH,
];

const ADMIN_STEPS: readonly ProductTourStep[] = [
  {
    id: "administration",
    title: "Administração",
    body: "Onde você cuida da equipe, dos dados da clínica e de como ela funciona.",
    ...navEntry("Administração"),
  },
  {
    id: "team",
    title: "Equipe e convites",
    body: "Convide pessoas por e-mail, escolha o perfil de cada uma e veja os convites pendentes.",
    targets: adminSection("/admin/equipe"),
    route: "/admin",
  },
  {
    id: "clinic",
    title: "Clínica",
    body: "Os dados impressos nos documentos e os ajustes do atendimento.",
    targets: adminSection("/admin/clinica"),
    route: "/admin",
  },
  {
    id: "rooms",
    title: "Consultórios e especialidades",
    body: "As salas de atendimento e as especialidades que a clínica oferece.",
    targets: adminSection("/admin/consultorios"),
    route: "/admin",
  },
  {
    id: "audit",
    title: "Registro de atividades",
    body: "Quem fez o quê e quando na clínica, para a auditoria e a LGPD.",
    targets: adminSection("/admin/auditoria"),
    route: "/admin",
  },
  SEARCH,
];

/** Clinicians first, then reception, then administration: the order of the app bar. */
const PROFILE_STEPS: readonly (readonly [Role, readonly ProductTourStep[]])[] = [
  ["DOCTOR", DOCTOR_STEPS],
  ["PSYCHOLOGIST", PSYCHOLOGIST_STEPS],
  ["SECRETARY", SECRETARY_STEPS],
  ["ADMIN", ADMIN_STEPS],
];

/** The tour of an account: the steps of each of its profiles, shared ones once, search last. */
export function productTourSteps(roles: readonly Role[]): ProductTourStep[] {
  return combineTourSteps(
    PROFILE_STEPS.filter(([role]) => roles.includes(role)).map(([, steps]) => steps),
    SEARCH.id,
  );
}
