/** pt-BR names of the `audit_logs.actor_role` values, for the console and its CSV. Client-safe. */
const ACTOR_ROLE_LABELS: Readonly<Record<string, string>> = {
  ADMIN: "Administração",
  SECRETARY: "Recepção",
  DOCTOR: "Médico(a)",
  PSYCHOLOGIST: "Psicólogo(a)",
  PLATFORM: "Plataforma",
  // Rows written by a migration (drizzle/0012) rather than a person.
  SYSTEM: "Sistema",
};

export function getAuditActorRoleLabel(role: string): string {
  return Object.hasOwn(ACTOR_ROLE_LABELS, role) ? (ACTOR_ROLE_LABELS[role] ?? role) : role;
}
