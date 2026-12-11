import { and, eq, isNull, sql } from "drizzle-orm";
import { clinicInvitations, users } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import { clinicRolesOf } from "@/lib/admin/admin-user-access";
import { AdminUserConflictError, AdminUserValidationError } from "@/lib/admin/admin-user-schemas";
import { generateInvitationCode, hashInvitationCode, INVITATION_TTL_MS } from "./invitation-code";
import { assertMembershipGrantable } from "./invitation-membership";
import type { InvitationMembership } from "./invitation-membership";

export interface InvitationRequest {
  /** Normalised (lower-case) email of the account the code is for. */
  readonly email: string;
  readonly membership: InvitationMembership;
  /** The inviting ADMIN, or `null` for the platform operator. */
  readonly invitedBy: string | null;
  /**
   * The account to create when the email has none; it must replace the password at first login.
   * `null` when no name was given: an email without an account is then refused.
   */
  readonly newAccount: { readonly passwordHash: string; readonly fullName: string } | null;
  readonly now: Date;
}

export interface IssuedInvitation {
  readonly invitationId: string;
  /** Shown once; only its hash is stored. */
  readonly code: string;
  readonly expiresAt: Date;
  readonly accountCreated: boolean;
}

/**
 * Issues an invitation to join the clinic of `tx` (spec 02, tickets 14 and 17), shared by the
 * ADMIN's "Adicionar membro" and the operator's `clinic-admin add-member`. Nothing is linked: the
 * clinic gets a pending single-use code (72 h, stored hashed) the account's holder accepts after
 * signing in. A new email also gets its account. A new code replaces any pending one for the same
 * email. Refuses a current member. The caller audits.
 */
export async function issueInvitation(tx: TenantTx, request: InvitationRequest): Promise<IssuedInvitation> {
  const [account] = await tx
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.email}) = ${request.email}`)
    .limit(1);
  // The clinic's own members are its own data: saying so reveals nothing about other clinics.
  if (account !== undefined && (await clinicRolesOf(tx, account.id)).length > 0) {
    throw new AdminUserConflictError(
      "USER_ALREADY_EXISTS",
      "User is already a member of the clinic",
      "Este usuário já é membro desta clínica.",
    );
  }
  await assertMembershipGrantable(tx, request.membership);

  let accountCreated = false;
  if (account === undefined) {
    if (request.newAccount === null) {
      throw new AdminUserValidationError(
        "ACCOUNT_NAME_REQUIRED",
        "The e-mail has no account yet: give the new account's full name.",
        "Informe o nome completo da nova conta.",
      );
    }
    const created = await tx
      .insert(users)
      .values({
        id: generateUuidV7(),
        email: request.email,
        passwordHash: request.newAccount.passwordHash,
        mustChangePassword: true,
        fullName: request.newAccount.fullName,
      })
      .onConflictDoNothing({ target: users.email })
      .returning({ id: users.id });
    accountCreated = created.length > 0;
  }

  await tx
    .delete(clinicInvitations)
    .where(
      and(
        // Explicit: the operator's owner connection is not confined by RLS.
        eq(clinicInvitations.clinicId, tx.__tenant),
        eq(clinicInvitations.email, request.email),
        isNull(clinicInvitations.acceptedAt),
      ),
    );
  const invitationId = generateUuidV7();
  const code = generateInvitationCode();
  const expiresAt = new Date(request.now.getTime() + INVITATION_TTL_MS);
  await tx.insert(clinicInvitations).values({
    id: invitationId,
    email: request.email,
    codeHash: hashInvitationCode(code),
    membership: request.membership,
    invitedBy: request.invitedBy,
    expiresAt,
  });
  return { invitationId, code, expiresAt, accountCreated };
}
