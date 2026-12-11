import { and, eq, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import { getPlatformDb, platformTransaction } from "@/db";
import type { PlatformDb } from "@/db";
import { sessions, users } from "@/db/schema";
import { recordPlatformAuditEvent } from "@/lib/audit/audit-service";
import type { AuditEventInput } from "@/lib/audit/audit-service";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "@/lib/auth/password-policy";
import type { AuthActor } from "@/lib/auth/roles";
import { hashSessionToken } from "@/lib/auth/session";
import type { RequestClientMetadata } from "@/lib/auth/session";

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, "Informe a senha atual.").max(MAX_PASSWORD_LENGTH),
    newPassword: z
      .string()
      .min(
        MIN_PASSWORD_LENGTH,
        `A nova senha deve ter no mínimo ${MIN_PASSWORD_LENGTH} caracteres.`,
      )
      .max(MAX_PASSWORD_LENGTH, "Senha muito longa."),
  })
  .refine((value) => value.currentPassword !== value.newPassword, {
    message: "A nova senha deve ser diferente da atual.",
    path: ["newPassword"],
  });

export type ChangePasswordInput = z.input<typeof changePasswordSchema>;

/**
 * Lets a user replace their own password after proving the current one.
 * Revokes every other session of that user and audits the change atomically.
 * Returns `false` when the current password does not match.
 */
export async function changeOwnPassword(
  actor: AuthActor,
  currentSessionToken: string,
  input: ChangePasswordInput,
  clientMeta: RequestClientMetadata,
  db: PlatformDb = getPlatformDb(),
): Promise<boolean> {
  const parsed = changePasswordSchema.parse(input);

  const [user] = await db
    .select({ passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.id, actor.userId))
    .limit(1);

  const matches =
    user !== undefined && (await verifyPassword(parsed.currentPassword, user.passwordHash));

  const auditBase = {
    actorId: actor.userId,
    actorRole: actor.activeRole ?? actor.roles[0] ?? null,
    resourceType: "users",
    resourceId: actor.userId,
    ipAddress: clientMeta.ipAddress,
    userAgent: clientMeta.userAgent,
  } satisfies Omit<AuditEventInput, "action">;

  if (!matches) {
    await recordPlatformAuditEvent(db, { ...auditBase, action: "PASSWORD_CHANGE_FAILED" });
    return false;
  }

  const passwordHash = await hashPassword(parsed.newPassword);

  await platformTransaction(db, async (tx) => {
    const now = new Date();
    await tx
      .update(users)
      .set({ passwordHash, mustChangePassword: false, updatedAt: now })
      .where(eq(users.id, actor.userId));
    await tx
      .update(sessions)
      .set({ revokedAt: now })
      .where(
        and(
          eq(sessions.userId, actor.userId),
          ne(sessions.tokenHash, hashSessionToken(currentSessionToken)),
          isNull(sessions.revokedAt),
        ),
      );
    await recordPlatformAuditEvent(tx, { ...auditBase, action: "PASSWORD_CHANGED" });
  });

  return true;
}
