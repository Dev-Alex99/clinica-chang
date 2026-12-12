import type { AuthActor, Role } from "@/lib/auth/roles";

export const ROLE_LABELS_PT_BR: Readonly<Record<Role, string>> = {
  SECRETARY: "Recepção",
  DOCTOR: "Médico(a)",
  PSYCHOLOGIST: "Psicólogo(a)",
  ADMIN: "Administração",
};

/** "CRM 12345" when the actor holds a council registration in this clinic. */
export function councilLabel(actor: AuthActor): string | null {
  const number = actor.councilNumber?.trim() ?? "";
  return actor.councilType !== null && number.length > 0 ? `${actor.councilType} ${number}` : null;
}

/** The roles in words, care roles first: "Médico(a) · Administração". */
export function roleSummary(actor: AuthActor): string {
  const order: readonly Role[] = ["DOCTOR", "PSYCHOLOGIST", "SECRETARY", "ADMIN"];
  return order
    .filter((role) => actor.roles.includes(role))
    .map((role) => ROLE_LABELS_PT_BR[role])
    .join(" · ");
}

/** Up to two initials for the account button: "Ana Souza" → "AS". */
export function initialsOf(name: string): string {
  const words = name
    .split(/\s+/)
    .filter((word) => word.length > 0 && !/^(dr|dra|de|da|do|dos|das|e)\.?$/i.test(word));
  const first = words[0]?.[0] ?? "";
  const last = words.length > 1 ? (words[words.length - 1]?.[0] ?? "") : "";
  return `${first}${last}`.toUpperCase();
}
