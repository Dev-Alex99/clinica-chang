import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "@/db";
import type { ClinicId } from "@/db/clinic-id";
import { sessions, userMfaRecoveryCodes, users } from "@/db/schema";
import type { UserRole } from "@/db/schema";
import { createTenantScope } from "@/db/tenant-scope";
import type { TenantTx } from "@/db/tenant-scope";
import { clinicRolesOf } from "@/lib/admin/admin-user-access";
import { AdminUserConflictError } from "@/lib/admin/admin-user-schemas";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { hashPassword } from "@/lib/auth/password";
import { issueInvitation } from "@/lib/invitations/invitation-issue";
import { findClinic } from "./clinic-operations";
import {
  assertTenantContractApplied,
  findOrCreateAccount,
  generateTemporaryPassword,
  grantClinicRoles,
  PLATFORM_ACTOR_ROLE,
  userRolesSchema,
} from "./clinic-provisioning";
import type { ProvisioningSource } from "./clinic-provisioning";

/**
 * The operator's `clinic-admin add-member` (spec 02, D15 and ticket 17). By default it issues the
 * same invitation code an ADMIN issues, so an existing account joins only when its holder accepts.
 * `--force-link` links at once and makes an existing account replace its password and second
 * factor at the next login, as an accepted invitation into a second clinic does.
 */

const clinicMemberSchema = z.object({
  clinic: z.string().trim().min(1),
  email: z.string().trim().toLowerCase().email("Invalid e-mail.").max(255),
  fullName: z.string().trim().min(3, "Full name is too short.").max(200).optional(),
  roles: userRolesSchema,
});

export type ClinicMemberInput = z.input<typeof clinicMemberSchema> & {
  readonly source: ProvisioningSource;
};

const accountIdSchema = z.object({ id: z.string() });

async function findAccountId(tx: TenantTx, email: string): Promise<string | null> {
  const result = await tx.execute(sql`SELECT id FROM ${users} WHERE lower(${users.email}) = ${email} LIMIT 1`);
  const row = result.rows[0];
  return row === undefined ? null : accountIdSchema.parse(row).id;
}

function alreadyMember(): AdminUserConflictError {
  return new AdminUserConflictError(
    "USER_ALREADY_EXISTS",
    "User is already a member of the clinic",
    "Este usuário já é membro desta clínica.",
  );
}

export interface OperatorInvitation {
  readonly clinicId: ClinicId;
  /** Shown once to the operator, who hands it to the account's holder. */
  readonly code: string;
  readonly expiresAt: Date;
  /** Set only for an account created now; the holder signs in with it to accept the code. */
  readonly temporaryPassword: string | null;
}

/**
 * Invites the e-mail to the clinic with `roles` (no professional profile: the clinic's ADMIN
 * completes it after the holder accepts). A new e-mail gets its account with a temporary password.
 * Audited in the clinic as `PLATFORM_CLINIC_MEMBER_INVITED`.
 */
export async function inviteClinicMemberAsOperator(
  owner: AppDatabase,
  input: ClinicMemberInput,
): Promise<OperatorInvitation> {
  const parsed = clinicMemberSchema.parse(input);
  await assertTenantContractApplied(owner);
  const { clinicId } = await findClinic(owner, parsed.clinic);
  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await hashPassword(temporaryPassword);
  const roles: UserRole[] = Array.from(new Set(parsed.roles));

  return createTenantScope(clinicId, owner).run(async (tx) => {
    const issued = await issueInvitation(tx, {
      email: parsed.email,
      membership: { schemaVersion: 1, roles, professional: null },
      invitedBy: null,
      newAccount: parsed.fullName === undefined ? null : { passwordHash, fullName: parsed.fullName },
      now: new Date(),
    });
    await recordAuditEvent(tx, {
      actorRole: PLATFORM_ACTOR_ROLE,
      action: "PLATFORM_CLINIC_MEMBER_INVITED",
      resourceType: "clinic_invitation",
      resourceId: issued.invitationId,
      metadata: { source: input.source, roles, accountCreated: issued.accountCreated },
    });
    return {
      clinicId,
      code: issued.code,
      expiresAt: issued.expiresAt,
      temporaryPassword: issued.accountCreated ? temporaryPassword : null,
    };
  });
}

export interface ForceLinkedMember {
  readonly clinicId: ClinicId;
  readonly userId: string;
  readonly grantedRoles: readonly UserRole[];
  /** Shown once: the account's new temporary password, for a new or an existing account alike. */
  readonly temporaryPassword: string;
}

/**
 * Replaces the password of an existing account with a temporary one and clears its second factor
 * (marking it required), ending every open session: whoever knew the old credentials, such as
 * another clinic's ADMIN, can no longer use them, and the holder enrols anew at the next login.
 */
async function resetCredentials(tx: TenantTx, userId: string, temporaryPassword: string): Promise<void> {
  const now = new Date();
  await tx
    .update(users)
    .set({
      passwordHash: await hashPassword(temporaryPassword),
      mustChangePassword: true,
      mfaRequired: true,
      mfaEnabled: false,
      mfaSecretEnc: null,
      mfaLastUsedStep: null,
      updatedAt: now,
    })
    .where(eq(users.id, userId));
  await tx.delete(userMfaRecoveryCodes).where(eq(userMfaRecoveryCodes.userId, userId));
  await tx
    .update(sessions)
    .set({ revokedAt: now })
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
}

/**
 * `add-member --force-link`: makes the e-mail's account a member of the clinic at once, without
 * an invitation. A new e-mail gets its account with a temporary password; an existing account
 * gets a new temporary password and loses its second factor (see {@link resetCredentials}).
 * Refuses a current member. Audited in the clinic as `PLATFORM_CLINIC_MEMBER_FORCE_LINKED`.
 */
export async function forceLinkClinicMember(owner: AppDatabase, input: ClinicMemberInput): Promise<ForceLinkedMember> {
  const parsed = clinicMemberSchema.parse(input);
  await assertTenantContractApplied(owner);
  const { clinicId } = await findClinic(owner, parsed.clinic);

  return createTenantScope(clinicId, owner).run(async (tx) => {
    const existingId = await findAccountId(tx, parsed.email);
    if (existingId !== null && (await clinicRolesOf(tx, existingId)).length > 0) {
      throw alreadyMember();
    }
    const account = await findOrCreateAccount(tx, {
      email: parsed.email,
      ...(parsed.fullName === undefined ? {} : { fullName: parsed.fullName }),
    });
    let temporaryPassword = account.temporaryPassword;
    if (temporaryPassword === null) {
      temporaryPassword = generateTemporaryPassword();
      await resetCredentials(tx, account.userId, temporaryPassword);
    }
    const grantedRoles = await grantClinicRoles(tx, account.userId, parsed.roles);
    await recordAuditEvent(tx, {
      actorRole: PLATFORM_ACTOR_ROLE,
      action: "PLATFORM_CLINIC_MEMBER_FORCE_LINKED",
      resourceType: "users",
      resourceId: account.userId,
      metadata: {
        source: input.source,
        roles: grantedRoles,
        accountCreated: account.temporaryPassword !== null,
        credentialsReset: account.temporaryPassword === null,
      },
    });
    return { clinicId, userId: account.userId, grantedRoles, temporaryPassword };
  });
}
