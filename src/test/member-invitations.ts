import { eq, sql } from "drizzle-orm";
import { userTermsAcceptances, users } from "@/db/schema";
import { getAdminUser } from "@/lib/admin/users-service";
import type { AdminUserSummary, CreateAdminUserInput } from "@/lib/admin/users-service";
import type { AuthActor } from "@/lib/auth/roles";
import { createSession } from "@/lib/auth/session";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { acceptClinicInvitation } from "@/lib/invitations/invitation-acceptance";
import type { InvitationDependencies } from "@/lib/invitations/invitation-acceptance";
import { inviteClinicMember } from "@/lib/invitations/invitation-service";
import { CURRENT_PLATFORM_TERMS_VERSION } from "@/lib/privacy/platform-terms-content";
import type { TestClinic, TestDatabases } from "./test-clinic";

const META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-member-invitation",
};

/** New password and the current one, for an account that joins while already in another clinic. */
export interface JoiningCredentials {
  readonly currentPassword: string;
  readonly newPassword: string;
}

/**
 * Adds a member the only way there is: the clinic's admin invites the email and the account's
 * holder accepts the code from a session of its own. A temporary password is set aside for the
 * acceptance and kept owed afterwards, so the account ends as a fresh invitation leaves it.
 */
export async function addMemberByInvitation(
  databases: TestDatabases,
  clinic: TestClinic,
  admin: AuthActor,
  input: CreateAdminUserInput,
  credentials?: JoiningCredentials,
): Promise<AdminUserSummary> {
  const { invitation } = await inviteClinicMember(clinic.scope, admin, input, META);
  const [account] = await databases.owner
    .select({ id: users.id, mustChangePassword: users.mustChangePassword })
    .from(users)
    .where(sql`lower(${users.email}) = ${invitation.email}`);
  if (account === undefined) {
    throw new Error("The invited account does not exist");
  }

  await databases.owner
    .update(users)
    .set({ mustChangePassword: false })
    .where(eq(users.id, account.id));
  await databases.owner
    .insert(userTermsAcceptances)
    .values({ userId: account.id, termsVersion: CURRENT_PLATFORM_TERMS_VERSION })
    .onConflictDoNothing({
      target: [userTermsAcceptances.userId, userTermsAcceptances.termsVersion],
    });
  const session = await createSession(account.id, null, null, databases.app);
  const deps: InvitationDependencies = {
    db: databases.app,
    limiter: () => Promise.resolve({ allowed: true, count: 1, remaining: 1, retryAfterSeconds: 0 }),
    clock: () => new Date(),
  };
  const outcome = await acceptClinicInvitation(
    session.token,
    { code: invitation.code, ...credentials },
    META,
    deps,
  );
  await databases.owner
    .update(users)
    .set({ mustChangePassword: account.mustChangePassword })
    .where(eq(users.id, account.id));
  if (outcome.kind !== "ACCEPTED") {
    throw new Error(`The invitation was not accepted: ${outcome.kind}`);
  }
  return getAdminUser(clinic.scope, admin, account.id);
}
