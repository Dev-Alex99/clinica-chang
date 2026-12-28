import { and, eq, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import type { PlatformDb } from "@/db";
import { clinicInvitations, clinics, sessions, userMfaRecoveryCodes, users } from "@/db/schema";
import { locateTenantScope } from "@/db/tenant-scope";
import type { TenantTx } from "@/db/tenant-scope";
import {
  belongsToOtherClinic,
  clinicRolesOf,
  translateWriteError,
} from "@/lib/admin/admin-user-access";
import { recordAuditEvent, recordPlatformAuditEvent } from "@/lib/audit/audit-service";
import type { ClinicMembership } from "@/lib/auth/clinic-membership";
import { defaultMfaDependencies } from "@/lib/auth/mfa/mfa-service";
import { isMfaRequired } from "@/lib/auth/mfa/mfa-policy";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "@/lib/auth/password-policy";
import { recordClinicSelected, resolveSessionContext } from "@/lib/auth/session";
import type { RequestClientMetadata, SessionIdentity } from "@/lib/auth/session";
import { defaultInvitationAttemptLimiter } from "./attempt-limiter";
import type { InvitationAttemptLimiter } from "./attempt-limiter";
import { hashInvitationCode } from "./invitation-code";
import { grantMembership, invitationMembershipSchema } from "./invitation-membership";
import type { InvitationMembership } from "./invitation-membership";

export const invitationAcceptanceSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(1, "Informe o código do convite.")
      .max(32, "Código do convite inválido."),
    currentPassword: z
      .string()
      .min(1, "Informe a senha atual.")
      .max(MAX_PASSWORD_LENGTH)
      .optional(),
    newPassword: z
      .string()
      .min(
        MIN_PASSWORD_LENGTH,
        `A nova senha deve ter no mínimo ${MIN_PASSWORD_LENGTH} caracteres.`,
      )
      .max(MAX_PASSWORD_LENGTH, "Senha muito longa.")
      .optional(),
  })
  .refine(
    (value) => value.newPassword === undefined || value.newPassword !== value.currentPassword,
    {
      message: "A nova senha deve ser diferente da atual.",
      path: ["newPassword"],
    },
  );

export type InvitationAcceptanceInput = z.input<typeof invitationAcceptanceSchema>;

export interface InvitationDependencies {
  readonly db: PlatformDb;
  readonly limiter: InvitationAttemptLimiter;
  readonly clock: () => Date;
}

export function defaultInvitationDependencies(): InvitationDependencies {
  const { db, clock } = defaultMfaDependencies();
  return { db, limiter: defaultInvitationAttemptLimiter, clock };
}

export type InvitationAcceptanceOutcome =
  | { readonly kind: "UNAUTHENTICATED" }
  /** The account must accept the current Platform Terms of Use first. */
  | { readonly kind: "TERMS_ACCEPTANCE_REQUIRED" }
  /** The session owes a second factor in its clinic; it enrols before accepting anything. */
  | { readonly kind: "MFA_ENROLLMENT_REQUIRED" }
  | { readonly kind: "RATE_LIMITED"; readonly retryAfterSeconds: number }
  /** Unknown, used, expired, of a suspended clinic or for another account: all look the same. */
  | { readonly kind: "INVALID_CODE" }
  | { readonly kind: "ALREADY_MEMBER" }
  /** The account already works in another clinic: accepting must replace its password. */
  | { readonly kind: "NEW_PASSWORD_REQUIRED" }
  | { readonly kind: "CURRENT_PASSWORD_INVALID" }
  | {
      readonly kind: "ACCEPTED";
      readonly clinic: ClinicMembership;
      /** A second factor must be enrolled before the session works in any clinic. */
      readonly mfaSetupRequired: boolean;
    };

interface AcceptanceRequest {
  readonly identity: SessionIdentity;
  readonly codeHash: string;
  readonly currentPassword: string | undefined;
  readonly newPassword: string | undefined;
  readonly clientMeta: RequestClientMetadata;
  readonly now: Date;
}

/**
 * Replaces the password the account had (someone at the clinic that created it may know it) and
 * clears its second factor, which the session must enrol anew. Every other session ends.
 */
async function rotateCredentials(
  tx: TenantTx,
  identity: SessionIdentity,
  newPassword: string,
  now: Date,
) {
  await tx
    .update(users)
    .set({
      passwordHash: await hashPassword(newPassword),
      mustChangePassword: false,
      mfaRequired: true,
      mfaEnabled: false,
      mfaSecretEnc: null,
      mfaLastUsedStep: null,
      updatedAt: now,
    })
    .where(eq(users.id, identity.userId));
  await tx.delete(userMfaRecoveryCodes).where(eq(userMfaRecoveryCodes.userId, identity.userId));
  await tx
    .update(sessions)
    .set({ revokedAt: now })
    .where(
      and(
        eq(sessions.userId, identity.userId),
        ne(sessions.id, identity.sessionId),
        isNull(sessions.revokedAt),
      ),
    );
}

async function acceptInClinic(
  tx: TenantTx,
  request: AcceptanceRequest,
): Promise<InvitationAcceptanceOutcome> {
  const { identity, now } = request;
  const [invitation] = await tx
    .select({
      id: clinicInvitations.id,
      email: clinicInvitations.email,
      membership: clinicInvitations.membership,
      invitedBy: clinicInvitations.invitedBy,
      expiresAt: clinicInvitations.expiresAt,
    })
    .from(clinicInvitations)
    .where(
      and(eq(clinicInvitations.codeHash, request.codeHash), isNull(clinicInvitations.acceptedAt)),
    )
    .for("update")
    .limit(1);
  const [account] = await tx
    .select({
      email: users.email,
      passwordHash: users.passwordHash,
      mfaEnabled: users.mfaEnabled,
      mfaRequired: users.mfaRequired,
    })
    .from(users)
    .where(eq(users.id, identity.userId))
    .limit(1);
  if (
    invitation === undefined ||
    account === undefined ||
    invitation.expiresAt.getTime() <= now.getTime() ||
    invitation.email !== account.email.toLowerCase()
  ) {
    return { kind: "INVALID_CODE" };
  }
  if ((await clinicRolesOf(tx, identity.userId)).length > 0) {
    return { kind: "ALREADY_MEMBER" };
  }

  // Joining while already in another clinic: whoever administers that clinic may know the
  // password, so the holder of the code replaces it here, together with the second factor.
  const joinsAnotherClinic = await belongsToOtherClinic(tx, identity.userId);
  if (joinsAnotherClinic) {
    if (request.currentPassword === undefined || request.newPassword === undefined) {
      return { kind: "NEW_PASSWORD_REQUIRED" };
    }
    if (!(await verifyPassword(request.currentPassword, account.passwordHash))) {
      return { kind: "CURRENT_PASSWORD_INVALID" };
    }
  }

  const membership: InvitationMembership = invitationMembershipSchema.parse(invitation.membership);
  await tx
    .update(clinicInvitations)
    .set({ acceptedAt: now, acceptedBy: identity.userId })
    .where(eq(clinicInvitations.id, invitation.id));
  await grantMembership(tx, identity.userId, membership, invitation.invitedBy);
  if (joinsAnotherClinic && request.newPassword !== undefined) {
    await rotateCredentials(tx, identity, request.newPassword, now);
  }

  await recordAuditEvent(tx, {
    actorId: identity.userId,
    actorRole: membership.roles[0] ?? null,
    action: "INVITATION_ACCEPTED",
    resourceType: "clinic_invitation",
    resourceId: invitation.id,
    ipAddress: request.clientMeta.ipAddress,
    userAgent: request.clientMeta.userAgent,
    metadata: { roles: membership.roles, credentialsReplaced: joinsAnotherClinic },
  });
  // An account with no other clinic starts working in this one right away.
  if (!joinsAnotherClinic) {
    await tx
      .update(sessions)
      .set({ activeClinicId: tx.__tenant })
      .where(eq(sessions.id, identity.sessionId));
    await recordClinicSelected(tx, identity, membership.roles, request.clientMeta, "invitation");
  }

  const [clinic] = await tx
    .select({ displayName: clinics.displayName })
    .from(clinics)
    .where(eq(clinics.id, tx.__tenant));
  const mfaEnabled = account.mfaEnabled && !joinsAnotherClinic;
  return {
    kind: "ACCEPTED",
    clinic: { clinicId: tx.__tenant, displayName: clinic?.displayName ?? "" },
    mfaSetupRequired:
      !mfaEnabled &&
      isMfaRequired({ mfaRequired: account.mfaRequired || joinsAnotherClinic }, membership.roles),
  };
}

/**
 * Accepts an invitation with its code for the account signed in behind `token` (spec 02, ticket
 * 14). Only a live session of the account itself may do it: it passed the account's password and,
 * if enrolled, its second factor; a temporary password must be replaced first. Every attempt,
 * right or wrong, spends one of the account's attempts. The code must be the account's own (the
 * invitation's email), unused and unexpired. Joining while already in another clinic replaces the
 * password and the second factor in the same transaction. Acceptance is audited in the clinic that
 * invited; failures, whose clinic is not known, as platform events.
 */
export async function acceptClinicInvitation(
  token: string,
  input: InvitationAcceptanceInput,
  clientMeta: RequestClientMetadata,
  deps: InvitationDependencies = defaultInvitationDependencies(),
): Promise<InvitationAcceptanceOutcome> {
  const parsed = invitationAcceptanceSchema.parse(input);
  const session = await resolveSessionContext(token, { db: deps.db });
  if (session.kind === "UNAUTHENTICATED") {
    return { kind: "UNAUTHENTICATED" };
  }
  if (session.kind === "TERMS_ACCEPTANCE_REQUIRED") {
    return { kind: "TERMS_ACCEPTANCE_REQUIRED" };
  }
  if (session.kind === "MFA_ENROLLMENT_REQUIRED") {
    return { kind: "MFA_ENROLLMENT_REQUIRED" };
  }
  const { identity } = session;

  const recordFailure = (reason: string) =>
    recordPlatformAuditEvent(deps.db, {
      actorId: identity.userId,
      action: "INVITATION_ACCEPT_FAILED",
      resourceType: "auth",
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: { reason },
    });

  const limit = await deps.limiter(identity.userId);
  if (!limit.allowed) {
    await recordFailure("rate_limited");
    return { kind: "RATE_LIMITED", retryAfterSeconds: limit.retryAfterSeconds };
  }

  const codeHash = hashInvitationCode(parsed.code);
  const scope = await locateTenantScope("invitationCode", codeHash, deps.db);
  const outcome: InvitationAcceptanceOutcome =
    scope === null
      ? { kind: "INVALID_CODE" }
      : await scope
          .run((tx) =>
            acceptInClinic(tx, {
              identity,
              codeHash,
              currentPassword: parsed.currentPassword,
              newPassword: parsed.newPassword,
              clientMeta,
              now: deps.clock(),
            }),
          )
          .catch((error: unknown) => {
            // A council number or room that changed since the invitation was issued.
            throw translateWriteError(error, "Não foi possível aceitar o convite.");
          });
  if (outcome.kind === "INVALID_CODE") {
    await recordFailure("invalid_code");
  } else if (outcome.kind === "CURRENT_PASSWORD_INVALID") {
    await recordFailure("current_password_invalid");
  }
  return outcome;
}
