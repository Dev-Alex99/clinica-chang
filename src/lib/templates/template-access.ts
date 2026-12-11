import type { ClinicalTemplateCategory, ClinicalTemplateScope } from "@/db/schema/enums";
import { hasActiveCouncil, hasRole } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";
import { TEMPLATE_CATEGORY_DOMAIN, templateCategoriesOf } from "./template-content";
import type { TemplateDomain } from "./template-content";

/**
 * Who may see and change which clinical templates (spec 03, D8). Pure: the service applies it to
 * the rows it loads and builds its queries from it.
 *
 * - A doctor (CRM) sees their own personal medical templates and every clinic template.
 * - A psychologist (CRP) sees only their own personal `PSYCHOLOGY_SESSION` templates.
 * - An ADMIN sees the clinic templates and may edit or remove them; without a council it authors none.
 */
export interface TemplateAccess {
  /** The professional profile that authors templates; `null` for an ADMIN without council. */
  readonly professionalId: string | null;
  /** The council's domain of the professional, if any. */
  readonly domain: TemplateDomain | null;
  readonly isAdmin: boolean;
}

export interface TemplateOwnership {
  readonly professionalId: string;
  readonly category: ClinicalTemplateCategory;
  readonly scope: ClinicalTemplateScope;
}

export function resolveTemplateAccess(actor: AuthActor): TemplateAccess | null {
  if (actor.isActive === false) {
    return null;
  }
  const isAdmin = hasRole(actor, "ADMIN");
  let domain: TemplateDomain | null = null;
  if (hasRole(actor, "DOCTOR") && hasActiveCouncil(actor, "CRM")) {
    domain = "MEDICAL";
  } else if (hasRole(actor, "PSYCHOLOGIST") && hasActiveCouncil(actor, "CRP")) {
    domain = "PSYCHOLOGY";
  }
  const professionalId = domain === null ? null : actor.professionalId;
  if (domain === null && !isAdmin) {
    return null;
  }
  return { professionalId, domain, isAdmin };
}

/** The categories the actor may list: their council's, or the medical ones for an ADMIN. */
export function listableCategories(access: TemplateAccess): readonly ClinicalTemplateCategory[] {
  return templateCategoriesOf(access.domain ?? "MEDICAL");
}

/** Whether the actor may author templates of `category` (their own council's domain only). */
export function canAuthor(access: TemplateAccess, category: ClinicalTemplateCategory): boolean {
  return access.professionalId !== null && access.domain === TEMPLATE_CATEGORY_DOMAIN[category];
}

export function isAuthor(access: TemplateAccess, template: TemplateOwnership): boolean {
  return access.professionalId !== null && template.professionalId === access.professionalId;
}

export function canRead(access: TemplateAccess, template: TemplateOwnership): boolean {
  if (!listableCategories(access).includes(template.category)) {
    return false;
  }
  return isAuthor(access, template) || template.scope === "CLINIC";
}

/** A personal template is its author's; a clinic one, its author's or any ADMIN's. */
export function canEdit(access: TemplateAccess, template: TemplateOwnership): boolean {
  if (!canRead(access, template)) {
    return false;
  }
  return isAuthor(access, template) || (template.scope === "CLINIC" && access.isAdmin);
}
