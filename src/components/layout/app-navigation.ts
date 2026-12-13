import type { Role } from "@/lib/auth/roles";

/** A route of the app bar. `currentFor` is the path whose subtree marks it as the current page. */
export interface NavEntry {
  readonly label: string;
  readonly href: string;
  readonly currentFor: string;
  /** Paths under `currentFor` that belong to another entry (Modelos under Início). */
  readonly except?: readonly string[];
  /** Shows the pending-items count beside the label (Início). */
  readonly showsInboxCount?: boolean;
}

export interface NavGroup {
  /** The group's name in the drawer, where a member of both groups sees them apart. */
  readonly label: "Atendimento" | "Clínica";
  readonly entries: readonly NavEntry[];
}

const INICIO: NavEntry = {
  label: "Início",
  href: "/atendimento",
  currentFor: "/atendimento",
  except: ["/atendimento/modelos"],
  showsInboxCount: true,
};
// "Meus pacientes": the patients the clinician attended (spec 07, ticket 01).
const CLINICIAN_PATIENTS: NavEntry = {
  label: "Pacientes",
  href: "/pacientes",
  currentFor: "/pacientes",
};
const MODELOS: NavEntry = {
  label: "Modelos",
  href: "/atendimento/modelos",
  currentFor: "/atendimento/modelos",
};
// Recepção is the waiting room; Agenda and Pacientes are its sibling routes (spec 05 ticket 03).
const RECEPCAO: NavEntry = {
  label: "Recepção",
  href: "/recepcao",
  currentFor: "/recepcao",
  except: ["/recepcao/agenda", "/recepcao/pacientes"],
};
const AGENDA: NavEntry = {
  label: "Agenda",
  href: "/recepcao/agenda",
  currentFor: "/recepcao/agenda",
};
const RECEPTION_PATIENTS: NavEntry = {
  label: "Pacientes",
  href: "/recepcao/pacientes",
  currentFor: "/recepcao/pacientes",
};
// The same page for an ADMIN who is also a DOCTOR, whose "Pacientes" is Meus pacientes (09/03).
const RECEPTION_REGISTRY: NavEntry = { ...RECEPTION_PATIENTS, label: "Cadastro" };
const CAIXA: NavEntry = {
  label: "Caixa",
  href: "/financeiro",
  currentFor: "/financeiro",
};
const ADMINISTRACAO: NavEntry = {
  label: "Administração",
  href: "/admin",
  currentFor: "/admin",
};

/**
 * The app bar's navigation for a set of roles (spec 05, "Mapa de navegação proposto"). A
 * clinician gets Início · Pacientes · Modelos; reception gets Recepção · Agenda · Pacientes ·
 * Caixa; ADMIN adds Administração. The reception entries come with SECRETARY, or with ADMIN
 * alongside a DOCTOR (who runs the clinic too; the reception's patients read "Cadastro" there,
 * beside Meus pacientes); an ADMIN alone sees only Administração. The bar is the reception's
 * only navigation: its pages carry no second menu (09/03).
 */
export function appNavigation(roles: readonly Role[]): readonly NavGroup[] {
  const isClinician = roles.includes("DOCTOR") || roles.includes("PSYCHOLOGIST");
  const isAdmin = roles.includes("ADMIN");
  const runsReception = roles.includes("SECRETARY") || (isAdmin && roles.includes("DOCTOR"));

  const clinic: NavEntry[] = [];
  if (runsReception) {
    clinic.push(RECEPCAO, AGENDA, isClinician ? RECEPTION_REGISTRY : RECEPTION_PATIENTS, CAIXA);
  }
  if (isAdmin) {
    clinic.push(ADMINISTRACAO);
  }

  const groups: NavGroup[] = [];
  if (isClinician) {
    groups.push({ label: "Atendimento", entries: [INICIO, CLINICIAN_PATIENTS, MODELOS] });
  }
  if (clinic.length > 0) {
    groups.push({ label: "Clínica", entries: clinic });
  }
  return groups;
}

function isUnder(pathname: string, path: string): boolean {
  return pathname === path || pathname.startsWith(`${path}/`);
}

/** Whether `entry` is the page at `pathname`. */
export function isCurrentEntry(entry: NavEntry, pathname: string): boolean {
  return (
    isUnder(pathname, entry.currentFor) &&
    !(entry.except ?? []).some((path) => isUnder(pathname, path))
  );
}
