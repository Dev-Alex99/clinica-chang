import type { TenantScope } from "@/db/tenant-scope";
import {
  authorizeUserChange,
  resolveActorRole,
  translateWriteError,
} from "@/lib/admin/admin-user-access";
import { createAdminUserSchema, DEFAULT_USER_EMAIL_DOMAIN } from "@/lib/admin/admin-user-schemas";
import type { CreateAdminUserInput } from "@/lib/admin/admin-user-schemas";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import type { AuthActor } from "@/lib/auth/roles";
import { hashPassword } from "@/lib/auth/password";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { issueInvitation } from "./invitation-issue";
import { membershipFromInput } from "./invitation-membership";

/**
 * The answer to "Adicionar membro". It is the same whether or not the email already had an
 * account (spec 02, ticket 14): no account id, no name, no hint of other clinics.
 */
export interface InvitedMember {
  readonly invitation: {
    readonly email: string;
    /** Shown once to the admin, who hands it to the professional in person. */
    readonly code: string;
    readonly expiresAt: Date;
  };
}

export interface InviteClinicMemberOptions {
  readonly now?: () => Date;
}

function normalizeIdentifierToEmail(identifier: string): string {
  const normalized = identifier.trim().toLowerCase();
  return normalized.includes("@") ? normalized : `${normalized}@${DEFAULT_USER_EMAIL_DOMAIN}`;
}

/**
 * Invites someone to the clinic by email (or user name at the default domain). Nothing is linked:
 * the clinic gets a pending invitation with a single-use code that expires in 72 hours, stored
 * hashed, which the account's holder accepts after signing in with their own credentials. A new
 * email also gets its account, with the temporary password typed here, and no clinic until it
 * accepts. A new code replaces any pending one for the same email. Fail-closed `MEMBER_INVITED`
 * audit in the clinic. Strictly `ADMIN`-only.
 */
export async function inviteClinicMember(
  scope: TenantScope,
  actor: AuthActor,
  input: CreateAdminUserInput,
  clientMeta: RequestClientMetadata,
  options: InviteClinicMemberOptions = {},
): Promise<InvitedMember> {
  await authorizeUserChange(scope, actor, "create", clientMeta, "Denied member invitation");

  const parsed = createAdminUserSchema.parse(input);
  const email = normalizeIdentifierToEmail(parsed.identifier);
  const membership = membershipFromInput(parsed);
  // Hashed whether or not the account exists, so the response time does not tell.
  const passwordHash = await hashPassword(parsed.password);
  const now = options.now?.() ?? new Date();

  try {
    return await scope.run(async (tx) => {
      const { invitationId, code, expiresAt } = await issueInvitation(tx, {
        email,
        membership,
        invitedBy: actor.userId,
        newAccount: { passwordHash, fullName: parsed.fullName },
        now,
      });

      await recordAuditEvent(tx, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "MEMBER_INVITED",
        resourceType: "clinic_invitation",
        resourceId: invitationId,
        patientId: null,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: {
          roles: membership.roles,
          hasProfessionalProfile: membership.professional !== null,
        },
      });

      return { invitation: { email, code, expiresAt } };
    });
  } catch (error: unknown) {
    throw translateWriteError(error, "Não foi possível criar o convite para este e-mail.");
  }
}
