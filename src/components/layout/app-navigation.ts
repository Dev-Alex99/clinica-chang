import type { Role } from "@/lib/auth/roles";

/** A route of the app bar. `currentFor` is the path whose subtree marks it as the current page. */
export interface NavLinkEntry {
  readonly kind: "link";
  readonly label: string;
  readonly href: string;
  readonly currentFor: string;
  /** Paths under `currentFor` that belong to another entry (Modelos under Início). */
  readonly except?: readonly string[];
  /** Shows the pending-items count beside the label (Início). */
  readonly showsInboxCount?: boolean;
}

/** "Pacientes" of a clinician: opens the patient search instead of a page. */
export interface NavSearchEntry {
  readonly kind: "search";
  readonly label: string;
}

export type NavEntry = NavLinkEntry | NavSearchEntry;

export interface NavGroup {
  /** The group's name in the drawer, where a member of both groups sees them apart. */
  readonly label: "Atendimento" | "Clínica";
  readonly entries: readonly NavEntry[];
}

const INICIO: NavLinkEntry = {
  kind: "link",
  label: "Início",
  href: "/atendimento",
  currentFor: "/atendimento",
  except: ["/atendimento/modelos"],
  showsInboxCount: true,
};
const CLINICIAN_PATIENTS: NavSearchEntry = { kind: "search", label: "Pacientes" };
const MODELOS: NavLinkEntry = {
  kind: "link",
  label: "Modelos",
  href: "/atendimento/modelos",
  currentFor: "/atendimento/modelos",
};
// Agenda and Pacientes become routes of their own with spec 05 ticket 03; until then they lead
// to the reception, which holds both as tabs, and only Recepção is marked current there.
const RECEPCAO: NavLinkEntry = {
  kind: "link",
  label: "Recepção",
  href: "/recepcao",
  currentFor: "/recepcao",
  except: ["/recepcao/agenda", "/recepcao/pacientes"],
};
const AGENDA: NavLinkEntry = {
  kind: "link",
  label: "Agenda",
  href: "/recepcao",
  currentFor: "/recepcao/agenda",
};
const RECEPTION_PATIENTS: NavLinkEntry = {
  kind: "link",
  label: "Pacientes",
  href: "/recepcao",
  currentFor: "/recepcao/pacientes",
};
const CAIXA: NavLinkEntry = {
  kind: "link",
  label: "Caixa",
  href: "/financeiro",
  currentFor: "/financeiro",
};
const ADMINISTRACAO: NavLinkEntry = {
  kind: "link",
  label: "Administração",
  href: "/admin",
  currentFor: "/admin",
};

/**
 * The app bar's navigation for a set of roles (spec 05, "Mapa de navegação proposto"). A
 * clinician gets Início · Pacientes · Modelos; reception gets Recepção · Agenda · Pacientes ·
 * Caixa; ADMIN adds Administração. The reception entries come with SECRETARY, or with ADMIN
 * alongside a DOCTOR (who runs the clinic too); an ADMIN alone sees only Administração.
 */
export function appNavigation(roles: readonly Role[]): readonly NavGroup[] {
  const isClinician = roles.includes("DOCTOR") || roles.includes("PSYCHOLOGIST");
  const isAdmin = roles.includes("ADMIN");
  const runsReception = roles.includes("SECRETARY") || (isAdmin && roles.includes("DOCTOR"));

  const clinic: NavEntry[] = [];
  if (runsReception) {
    clinic.push(RECEPCAO, AGENDA);
    if (!isClinician) {
      clinic.push(RECEPTION_PATIENTS);
    }
    clinic.push(CAIXA);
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
export function isCurrentEntry(entry: NavLinkEntry, pathname: string): boolean {
  return (
    isUnder(pathname, entry.currentFor) &&
    !(entry.except ?? []).some((path) => isUnder(pathname, path))
  );
}
