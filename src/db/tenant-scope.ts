import { sql } from "drizzle-orm";
import { z } from "zod";
import type { AppTransaction } from "@/lib/audit/audit-service";
import { parseClinicId } from "./clinic-id";
import type { ClinicId } from "./clinic-id";
import { getPlatformDb } from "./index";
import type { AppDatabase } from "./index";

export type { ClinicId } from "./clinic-id";
export { isClinicId, LEGACY_CLINIC_ID, parseClinicId } from "./clinic-id";

/** A transaction opened by a {@link TenantScope}: PostgreSQL RLS confines it to one clinic. */
export type TenantTx = AppTransaction & { readonly __tenant: ClinicId };

/** The only way business code reaches clinic tables (spec 02, D4). */
export interface TenantScope {
  readonly clinicId: ClinicId;
  /** Opens a transaction with app.clinic_id set locally; nested work reuses `tx`. */
  run<T>(operation: (tx: TenantTx) => Promise<T>): Promise<T>;
}

/**
 * A refusal that must stay on record although the transaction that raised it rolls back (a
 * chart opened without a basis, spec 03 ticket 20). `run` writes it in a transaction of its own.
 */
export interface AuditedRefusal {
  auditRefusal(tx: TenantTx): Promise<void>;
}

function isAuditedRefusal(error: unknown): error is AuditedRefusal {
  return (
    typeof error === "object" &&
    error !== null &&
    typeof Reflect.get(error, "auditRefusal") === "function"
  );
}

/**
 * Scope of one clinic. Each `run` is its own transaction with `app.clinic_id` set with
 * `set_config(..., true)`, so the setting ends with the transaction and never leaks to the next
 * request that reuses the pooled connection. An {@link AuditedRefusal} that ends a run is
 * audited in a second transaction before it is rethrown.
 */
export function createTenantScope(
  clinicId: ClinicId,
  database: AppDatabase = getPlatformDb(),
): TenantScope {
  function transaction<T>(operation: (tx: TenantTx) => Promise<T>): Promise<T> {
    return database.transaction(async (tx) => {
      await tx.execute(sql`SELECT set_config('app.clinic_id', ${clinicId}, true)`);
      return operation(Object.assign(tx, { __tenant: clinicId }));
    });
  }
  return {
    clinicId,
    async run(operation) {
      try {
        return await transaction(operation);
      } catch (error: unknown) {
        if (isAuditedRefusal(error)) {
          await transaction((tx) => error.auditRefusal(tx));
        }
        throw error;
      }
    },
  };
}

/**
 * `SECURITY DEFINER` functions that map a public token (its hash) to the clinic that issued it
 * (spec 02, D10). Each returns only the `clinic_id`, and only while that clinic is ACTIVE.
 */
export const CLINIC_LOCATORS = {
  onboardingToken: "locate_clinic_by_onboarding_token",
  consentToken: "locate_clinic_by_consent_token",
  tvDeviceToken: "locate_clinic_by_tv_device_token",
  /** `document_share_links.token_hash` (sha-256 hex of the shared link token). */
  shareToken: "locate_clinic_by_share_token",
  /** `clinical_documents.verification_code` as printed on the PDF. */
  verificationCode: "locate_clinic_by_verification_code",
  /** `clinic_invitations.code_hash` (sha-256 hex of the normalised code), while not yet accepted. */
  invitationCode: "locate_clinic_by_invitation_code",
  /** `clinics.slug`, for the public privacy notice page (`/privacidade/<slug>`). */
  clinicSlug: "locate_clinic_by_slug",
} as const;

export type ClinicLocator = keyof typeof CLINIC_LOCATORS;

const locatedClinicSchema = z.object({ clinic_id: z.string().nullable() });

/**
 * Finds the clinic behind a public token with its locator and opens that clinic's scope, or
 * returns `null` for an unknown token or a suspended clinic. Callers then read under RLS.
 */
export async function locateTenantScope(
  locator: ClinicLocator,
  key: string,
  database: AppDatabase = getPlatformDb(),
): Promise<TenantScope | null> {
  const result = await database.execute(
    sql`SELECT ${sql.identifier(CLINIC_LOCATORS[locator])}(${key}) AS clinic_id`,
  );
  const clinicId = locatedClinicSchema.parse(result.rows[0] ?? { clinic_id: null }).clinic_id;
  return clinicId === null ? null : createTenantScope(parseClinicId(clinicId), database);
}

/** An ACTIVE clinic as its public privacy notice names it: slug and public name only. */
export interface PublicClinicEntry {
  readonly slug: string;
  readonly displayName: string;
}

const publicClinicRowSchema = z.object({ slug: z.string(), display_name: z.string() });

/**
 * The ACTIVE clinics whose privacy notices are public (`list_public_privacy_notices`), for the
 * index page linked from the login, which has no clinic yet. Only what each notice page shows.
 */
export async function listPublicClinics(
  database: AppDatabase = getPlatformDb(),
): Promise<readonly PublicClinicEntry[]> {
  const result = await database.execute(
    sql`SELECT slug, display_name FROM list_public_privacy_notices()`,
  );
  return result.rows.map((row) => {
    const parsed = publicClinicRowSchema.parse(row);
    return { slug: parsed.slug, displayName: parsed.display_name };
  });
}
