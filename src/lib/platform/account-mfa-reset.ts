import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "@/db";
import { parseClinicId } from "@/db/clinic-id";
import type { ClinicId } from "@/db/clinic-id";
import { sessions, userMfaRecoveryCodes, userRoles, users } from "@/db/schema";
import { createTenantScope } from "@/db/tenant-scope";
import type { TenantTx } from "@/db/tenant-scope";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import type { AuditEventInput } from "@/lib/audit/audit-service";
import { ClinicProvisioningError, PLATFORM_ACTOR_ROLE } from "./clinic-provisioning";
import type { ProvisioningSource } from "./clinic-provisioning";

const resetAccountMfaSchema = z.object({
  email: z.string().trim().toLowerCase().email("Invalid e-mail.").max(255),
});

export type ResetAccountMfaInput = z.input<typeof resetAccountMfaSchema> & {
  readonly source: ProvisioningSource;
};

export interface AccountMfaReset {
  readonly userId: string;
  /** The clinics the reset was audited in: every clinic of the account. */
  readonly clinicIds: readonly ClinicId[];
  readonly revokedSessionsCount: number;
}

/**
 * Writes the same event in each of `clinicIds`, in one transaction. `audit_logs.clinic_id` takes
 * the transaction's `app.clinic_id`, so it is pointed at each clinic in turn and then back at the
 * clinic of the scope (`set_config(…, true)` is transaction-local, so nothing outlives it).
 *
 * Precondition: `ownerTx` runs as the schema owner (BYPASSRLS), as every `src/lib/platform` entry
 * point does. On the application role the `audit_logs` WITH CHECK refuses the inserts into the
 * other clinics and the whole transaction rolls back (fail-closed).
 */
async function recordInEachClinic(
  ownerTx: TenantTx,
  clinicIds: readonly ClinicId[],
  event: AuditEventInput,
): Promise<void> {
  for (const clinicId of clinicIds) {
    await ownerTx.execute(sql`SELECT set_config('app.clinic_id', ${clinicId}, true)`);
    await recordAuditEvent(ownerTx, event);
  }
  await ownerTx.execute(sql`SELECT set_config('app.clinic_id', ${ownerTx.__tenant}, true)`);
}

/** The clinics the account is a member of, read through the owner's handle (no RLS). */
async function clinicsOf(owner: AppDatabase | TenantTx, userId: string): Promise<ClinicId[]> {
  const memberships = await owner
    .selectDistinct({ clinicId: userRoles.clinicId })
    .from(userRoles)
    .where(eq(userRoles.userId, userId))
    .orderBy(asc(userRoles.clinicId));
  return memberships.map((row) => parseClinicId(row.clinicId));
}

/**
 * The operator's `clinic-admin reset-mfa` (spec 02, ticket 17): clears the second factor of an
 * account, typically one shared between clinics, whose factor no clinic's ADMIN may reset. Its
 * recovery codes go and every open session ends; roles that require MFA enrol anew at the next
 * login. Audited as `PLATFORM_ACCOUNT_MFA_RESET` in every clinic of the account, in the same
 * transaction as the change.
 */
export async function resetPlatformAccountMfa(
  owner: AppDatabase,
  input: ResetAccountMfaInput,
): Promise<AccountMfaReset> {
  const parsed = resetAccountMfaSchema.parse(input);
  const [account] = await owner
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.email}) = ${parsed.email}`)
    .limit(1);
  if (account === undefined) {
    throw new ClinicProvisioningError("ACCOUNT_NOT_FOUND");
  }
  // Any clinic of the account opens the scope; the clinics audited are read again inside it.
  const [firstClinic] = await clinicsOf(owner, account.id);
  if (firstClinic === undefined) {
    throw new ClinicProvisioningError("ACCOUNT_WITHOUT_CLINIC");
  }

  return createTenantScope(firstClinic, owner).run(async (tx) => {
    // Joining a clinic updates the account's row (new credentials), so with the row locked the
    // memberships read next are all the clinics that will ever see this reset.
    await tx.select({ id: users.id }).from(users).where(eq(users.id, account.id)).for("update");
    const clinicIds = await clinicsOf(tx, account.id);
    if (clinicIds.length === 0) {
      throw new ClinicProvisioningError("ACCOUNT_WITHOUT_CLINIC");
    }
    const now = new Date();
    await tx
      .update(users)
      .set({ mfaEnabled: false, mfaSecretEnc: null, mfaLastUsedStep: null, updatedAt: now })
      .where(eq(users.id, account.id));
    await tx.delete(userMfaRecoveryCodes).where(eq(userMfaRecoveryCodes.userId, account.id));
    const revoked = await tx
      .update(sessions)
      .set({ revokedAt: now })
      .where(and(eq(sessions.userId, account.id), isNull(sessions.revokedAt)))
      .returning({ id: sessions.id });
    await recordInEachClinic(tx, clinicIds, {
      actorRole: PLATFORM_ACTOR_ROLE,
      action: "PLATFORM_ACCOUNT_MFA_RESET",
      resourceType: "users",
      resourceId: account.id,
      metadata: { source: input.source, revokedSessionsCount: revoked.length },
    });
    return { userId: account.id, clinicIds, revokedSessionsCount: revoked.length };
  });
}
