import type { Role } from "./roles";

export type HomePath = "/atendimento" | "/recepcao" | "/admin" | "/login";

/**
 * Where `/` and the login take an account (spec 05, D3): a clinician to Início even when also
 * ADMIN (decision D-C), reception to Recepção, an ADMIN with no care role to Administração.
 */
export function homePathFor(roles: readonly Role[]): HomePath {
  if (roles.includes("DOCTOR") || roles.includes("PSYCHOLOGIST")) {
    return "/atendimento";
  }
  if (roles.includes("SECRETARY")) {
    return "/recepcao";
  }
  if (roles.includes("ADMIN")) {
    return "/admin";
  }
  return "/login";
}
