import { and, asc, count, desc, eq, ilike, like, or, sql } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { patients } from "@/db/schema";
import type { Patient } from "@/db/schema";
import type { TenantScope } from "@/db/tenant-scope";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { assertAuthorized } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { stripNonDigits } from "@/lib/validators/br";
import { searchPatientsQuerySchema } from "./patient-schemas";
import type { SearchPatientsQueryInput } from "./patient-schemas";
import { cpfPrefixOf } from "./patient-search-terms";
import { resolveActorRole } from "./patient-service";

export interface PatientListItem {
  readonly id: string;
  readonly cpf: string | null;
  readonly cns: string | null;
  readonly fullName: string;
  readonly socialName: string | null;
  readonly birthDate: string;
  readonly biologicalSex: Patient["biologicalSex"];
  readonly motherName: string | null;
  readonly phone: string;
  readonly phoneIsWhatsapp: boolean;
  readonly addressCity: string | null;
  readonly addressUf: string | null;
  readonly isActive: boolean;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface SearchPatientsResult {
  readonly items: readonly PatientListItem[];
  readonly total: number;
  readonly limit: number;
  readonly offset: number;
}

function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/**
 * Searches the clinic's patients by CPF (exact, or by a prefix of 6+ digits in `q`), CNS, phone, or a
 * substring of fullName / socialName that ignores accents and case.
 * Returns paginated demographic-only projections; other clinics' patients never match (RLS).
 */
export async function searchPatients(
  scope: TenantScope,
  actor: AuthActor,
  rawQuery: SearchPatientsQueryInput,
  clientMeta?: RequestClientMetadata,
): Promise<SearchPatientsResult> {
  assertAuthorized(actor, "patients", "read");

  const query = searchPatientsQuerySchema.parse(rawQuery);
  const filters: SQL[] = [];

  if (!query.includeInactive) {
    filters.push(eq(patients.isActive, true));
  }

  if (query.cpf !== undefined) {
    filters.push(eq(patients.cpf, query.cpf));
  }

  if (query.cns !== undefined) {
    filters.push(eq(patients.cns, query.cns));
  }

  if (query.phone !== undefined) {
    filters.push(ilike(patients.phone, `%${escapeLikePattern(query.phone)}%`));
  }

  if (query.q !== undefined) {
    const escapedTerm = escapeLikePattern(query.q);
    const digits = stripNonDigits(query.q);
    // Accents and case never matter: both sides are folded by patient_name_fold (migration 0066),
    // the same expression the trigram indexes cover.
    const foldedPattern = sql`'%' || patient_name_fold(${escapedTerm}) || '%'`;
    const termMatchers: SQL[] = [
      sql`patient_name_fold(${patients.fullName}) LIKE ${foldedPattern}`,
      sql`patient_name_fold(${patients.socialName}) LIKE ${foldedPattern}`,
    ];

    const cpfPrefix = cpfPrefixOf(query.q);
    if (cpfPrefix !== null) {
      termMatchers.push(like(patients.cpf, `${cpfPrefix}%`));
    }
    if (digits.length === 15) {
      termMatchers.push(eq(patients.cns, digits));
    }

    if (digits.length >= 4 && digits.length <= 13) {
      termMatchers.push(ilike(patients.phone, `%${escapeLikePattern(digits)}%`));
    }

    const combinedTermFilter = or(...termMatchers);
    if (combinedTermFilter !== undefined) {
      filters.push(combinedTermFilter);
    }
  }

  const whereClause = filters.length > 0 ? and(...filters) : undefined;

  return scope.run(async (tx) => {
    const items = await tx
      .select({
        id: patients.id,
        cpf: patients.cpf,
        cns: patients.cns,
        fullName: patients.fullName,
        socialName: patients.socialName,
        birthDate: patients.birthDate,
        biologicalSex: patients.biologicalSex,
        motherName: patients.motherName,
        phone: patients.phone,
        phoneIsWhatsapp: patients.phoneIsWhatsapp,
        addressCity: patients.addressCity,
        addressUf: patients.addressUf,
        isActive: patients.isActive,
        createdAt: patients.createdAt,
        updatedAt: patients.updatedAt,
      })
      .from(patients)
      .where(whereClause)
      .orderBy(asc(patients.fullName), desc(patients.createdAt))
      .limit(query.limit)
      .offset(query.offset);
    const [totalRow] = await tx.select({ total: count() }).from(patients).where(whereClause);
    const total = Number(totalRow?.total ?? 0);

    // Listing patients is a read of personal data (LGPD). The search text is never logged.
    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "PATIENTS_LISTED",
      resourceType: "patient",
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: { resultCount: items.length, offset: query.offset, filtered: filters.length > 0 },
    });

    return { items, total, limit: query.limit, offset: query.offset };
  });
}
