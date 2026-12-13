import { auditActionCategorySchema } from "@/lib/audit/audit-action-categories";
import { isAuditResourceType } from "@/lib/audit/audit-resource-types";

/**
 * The filters of Registro de atividades (09/04), kept in the address so a filtered view can be
 * reloaded or sent to a colleague. Each is "" when unset. The names are those of the API.
 */
export interface AuditFilters {
  readonly actorId: string;
  readonly category: string;
  readonly resourceType: string;
  readonly fromDate: string;
  readonly toDate: string;
}

export const AUDIT_FILTER_KEYS = [
  "actorId",
  "category",
  "resourceType",
  "fromDate",
  "toDate",
] as const satisfies readonly (keyof AuditFilters)[];

export const NO_AUDIT_FILTERS: AuditFilters = {
  actorId: "",
  category: "",
  resourceType: "",
  fromDate: "",
  toDate: "",
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The filters an address asks for; a value the API would refuse is dropped, not sent. */
export function readAuditFilters(params: URLSearchParams): AuditFilters {
  const value = (key: keyof AuditFilters, valid: (raw: string) => boolean): string => {
    const raw = params.get(key) ?? "";
    return valid(raw) ? raw : "";
  };
  return {
    actorId: value("actorId", (raw) => UUID.test(raw)),
    category: value("category", (raw) => auditActionCategorySchema.safeParse(raw).success),
    resourceType: value("resourceType", isAuditResourceType),
    fromDate: value("fromDate", (raw) => DATE.test(raw)),
    toDate: value("toDate", (raw) => DATE.test(raw)),
  };
}

/** The set filters as query parameters, in a stable order. */
export function auditFilterParams(filters: AuditFilters): URLSearchParams {
  const params = new URLSearchParams();
  for (const key of AUDIT_FILTER_KEYS) {
    if (filters[key].length > 0) params.set(key, filters[key]);
  }
  return params;
}

export function hasAuditFilters(filters: AuditFilters): boolean {
  return AUDIT_FILTER_KEYS.some((key) => filters[key].length > 0);
}

/** Rewrites the address without navigating: the table is already on screen. */
export function writeAuditFiltersToAddress(filters: AuditFilters): void {
  const url = new URL(window.location.href);
  for (const key of AUDIT_FILTER_KEYS) url.searchParams.delete(key);
  for (const [key, value] of auditFilterParams(filters)) url.searchParams.set(key, value);
  const next = `${url.pathname}${url.search}${url.hash}`;
  if (next !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
    window.history.replaceState(window.history.state, "", next);
  }
}
