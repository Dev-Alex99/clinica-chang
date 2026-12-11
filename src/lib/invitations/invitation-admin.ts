import { and, desc, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { clinicInvitations } from "@/db/schema";
import type { TenantScope } from "@/db/tenant-scope";
import { authorizeUserChange, resolveActorRole } from "@/lib/admin/admin-user-access";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { assertAuthorized } from "@/lib/auth/rbac";
import type { AuthActor, Role } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { invitationMembershipSchema } from "./invitation-membership";

/** An invitation of the clinic nobody has accepted yet, as its ADMIN sees it. */
export interface PendingInvitation {
  readonly id: string;
  /** First two characters of the local part, then `***@domain`: enough to tell them apart. */
  readonly maskedEmail: string;
  readonly roles: readonly Role[];
  readonly createdAt: Date;
  /** May be in the past: an expired code no longer works, and revoking it tidies the list. */
  readonly expiresAt: Date;
}

/** The invitation is not one of the clinic's pending invitations (unknown, accepted or of another clinic). */
export class InvitationNotFoundError extends Error {
  readonly code = "INVITATION_NOT_FOUND";
  readonly statusCode = 404;
  readonly userMessagePtBr = "Convite não encontrado.";

  constructor() {
    super("Pending invitation not found");
    this.name = "InvitationNotFoundError";
  }
}

export function maskInvitationEmail(email: string): string {
  const at = email.lastIndexOf("@");
  const local = at < 0 ? email : email.slice(0, at);
  const domain = at < 0 ? "" : email.slice(at);
  return `${local.slice(0, 2)}***${domain}`;
}

/**
 * The clinic's pending invitations, newest first, with the email masked and never the code
 * (only its hash is stored). Strictly `ADMIN`-only, like the team list.
 */
export async function listPendingInvitations(
  scope: TenantScope,
  actor: AuthActor,
): Promise<readonly PendingInvitation[]> {
  assertAuthorized(actor, "audit_logs", "read");
  assertAuthorized(actor, "clinic_config", "read");

  const rows = await scope.run((tx) =>
    tx
      .select({
        id: clinicInvitations.id,
        email: clinicInvitations.email,
        membership: clinicInvitations.membership,
        createdAt: clinicInvitations.createdAt,
        expiresAt: clinicInvitations.expiresAt,
      })
      .from(clinicInvitations)
      .where(
        and(eq(clinicInvitations.clinicId, scope.clinicId), isNull(clinicInvitations.acceptedAt)),
      )
      .orderBy(desc(clinicInvitations.createdAt)),
  );
  return rows.map((row) => ({
    id: row.id,
    maskedEmail: maskInvitationEmail(row.email),
    roles: invitationMembershipSchema.parse(row.membership).roles,
    createdAt: row.createdAt,
    expiresAt: row.expiresAt,
  }));
}

/**
 * Revokes a pending invitation of the clinic: its code stops working at once. An account created
 * with the invitation stays, with no clinic. Fail-closed `MEMBER_INVITATION_REVOKED` audit in the
 * clinic. Strictly `ADMIN`-only; another clinic's invitation is not found, like an unknown id.
 */
export async function revokeInvitation(
  scope: TenantScope,
  actor: AuthActor,
  invitationId: string,
  clientMeta: RequestClientMetadata,
): Promise<void> {
  await authorizeUserChange(scope, actor, "delete", clientMeta, "Denied invitation revocation");
  if (!z.string().uuid().safeParse(invitationId).success) {
    throw new InvitationNotFoundError();
  }

  await scope.run(async (tx) => {
    const revoked = await tx
      .delete(clinicInvitations)
      .where(
        and(
          eq(clinicInvitations.id, invitationId),
          eq(clinicInvitations.clinicId, scope.clinicId),
          isNull(clinicInvitations.acceptedAt),
        ),
      )
      .returning({ id: clinicInvitations.id, membership: clinicInvitations.membership });
    const [row] = revoked;
    if (row === undefined) {
      throw new InvitationNotFoundError();
    }
    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "MEMBER_INVITATION_REVOKED",
      resourceType: "clinic_invitation",
      resourceId: row.id,
      patientId: null,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: { roles: invitationMembershipSchema.parse(row.membership).roles },
    });
  });
}
