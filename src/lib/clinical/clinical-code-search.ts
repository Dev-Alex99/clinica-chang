import { and, asc, eq, ilike, or } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { ciap2Codes } from "@/db/schema";
import type { TenantScope } from "@/db/tenant-scope";
import { AuthorizationError, canAccessResource } from "@/lib/auth/rbac";
import { hasActiveCouncil, hasRole } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";
import { searchCid10Codes } from "./cid10-search";
import type { Cid10CodeItem } from "./cid10-search";
import { searchCodesQuerySchema } from "./clinical-schemas";
import type { SearchCodesQueryInput } from "./clinical-schemas";

export type { Cid10CodeItem } from "./cid10-search";

export interface Ciap2CodeItem {
  readonly code: string;
  readonly descriptionPt: string;
  readonly chapter: string;
  readonly component: number;
}

export type SearchClinicalCodesResult =
  | {
      readonly system: "CID10";
      readonly items: readonly Cid10CodeItem[];
    }
  | {
      readonly system: "CIAP2";
      readonly items: readonly Ciap2CodeItem[];
    };

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/**
 * Autocomplete search over active CID-10 or CIAP-2 reference catalogs (global tables, read
 * through the caller's scope like everything else). Accessible only to clinical
 * professionals with active CRM or CRP council registrations.
 */

export async function searchClinicalCodes(
  scope: TenantScope,
  actor: AuthActor,
  rawQuery: SearchCodesQueryInput,
): Promise<SearchClinicalCodesResult> {
  const isAuthorizedClinicalActor =
    canAccessResource(actor, "clinical_records", "read") ||
    (actor.isActive !== false && hasRole(actor, "PSYCHOLOGIST") && hasActiveCouncil(actor, "CRP"));

  if (!isAuthorizedClinicalActor) {
    throw new AuthorizationError({
      actorId: actor.userId,
      resource: "clinical_records",
      action: "read",
      userMessagePtBr: "Acesso negado para consulta de catálogos clínicos.",
    });
  }

  const query = searchCodesQuerySchema.parse(rawQuery);
  const trimmedQ = query.q.trim();

  if (query.system === "CID10") {
    return {
      system: "CID10",
      items: await searchCid10Codes(scope, actor.professionalId, trimmedQ, query.limit),
    };
  }

  const conditions: SQL[] = [eq(ciap2Codes.isActive, true)];
  if (trimmedQ.length > 0) {
    const escaped = escapeLikePattern(trimmedQ);
    const matcher = or(
      ilike(ciap2Codes.code, `%${escaped}%`),
      ilike(ciap2Codes.descriptionPt, `%${escaped}%`),
    );
    if (matcher !== undefined) {
      conditions.push(matcher);
    }
  }

  const items = await scope.run((tx) =>
    tx
      .select({
        code: ciap2Codes.code,
        descriptionPt: ciap2Codes.descriptionPt,
        chapter: ciap2Codes.chapter,
        component: ciap2Codes.component,
      })
      .from(ciap2Codes)
      .where(and(...conditions))
      .orderBy(asc(ciap2Codes.code))
      .limit(query.limit),
  );

  return { system: "CIAP2", items };
}
