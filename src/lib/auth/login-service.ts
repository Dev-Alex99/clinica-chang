import { eq, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "@/db";
import { professionals, userRoles, users } from "@/db/schema";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { assertValidTotp, defaultMfaDependencies, MfaError, redeemRecoveryCode } from "@/lib/auth/mfa/mfa-service";
import type { MfaDependencies } from "@/lib/auth/mfa/mfa-service";
import { isMfaRequiredForRoles } from "@/lib/auth/mfa/mfa-policy";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import type { Role } from "@/lib/auth/roles";
import { createSession, getSessionActor, revokeSession } from "@/lib/auth/session";
import type { CreatedSession, RequestClientMetadata } from "@/lib/auth/session";

const DEFAULT_USERNAME_DOMAIN = "clinicachang.cloud";

export const loginBodySchema = z
  .object({
    identifier: z.string().trim().min(1).max(255).optional(),
    email: z.string().trim().min(1).max(255).optional(),
    unlockCurrentSession: z.boolean().optional(),
    password: z.string().min(1, "Senha obrigatória."),
    totpCode: z.string().trim().min(1).max(16).optional(),
    recoveryCode: z.string().trim().min(1).max(32).optional(),
  })
  .refine(
    (value) =>
      (value.identifier !== undefined && value.identifier.length > 0) ||
      (value.email !== undefined && value.email.length > 0) ||
      value.unlockCurrentSession === true,
    { message: "Informe um usuário ou e-mail válido." },
  );

export interface PasswordLoginInput {
  /** User name or e-mail, already trimmed and lowercased; empty when unlocking. */
  readonly identifier: string;
  readonly password: string;
  /** Re-enter the password of the current (locked) session instead of naming a user. */
  readonly unlockCurrentSession: boolean;
  readonly totpCode?: string;
  readonly recoveryCode?: string;
}

export interface PasswordLoginContext {
  /** Token of the session being replaced, if any; it is revoked on success. */
  readonly currentSessionToken: string;
  readonly clientMeta: RequestClientMetadata;
}

export interface LoggedInActor {
  readonly userId: string;
  readonly email: string;
  readonly fullName: string;
  readonly roles: readonly Role[];
  readonly isActive: boolean;
  readonly professionalId: string | null;
  readonly councilType: string | null;
  readonly councilNumber: string | null;
  readonly councilActive?: boolean;
}

export type PasswordLoginOutcome =
  | { readonly kind: "SESSION_EXPIRED" }
  | { readonly kind: "INVALID_CREDENTIALS" }
  | { readonly kind: "NO_ROLES" }
  /** Password accepted; the account has a second factor and no code was sent. */
  | { readonly kind: "MFA_REQUIRED" }
  | { readonly kind: "MFA_INVALID" }
  | { readonly kind: "MFA_RATE_LIMITED"; readonly retryAfterSeconds: number }
  | {
      readonly kind: "SUCCESS";
      readonly session: CreatedSession;
      readonly actor: LoggedInActor;
      readonly mustChangePassword: boolean;
      /** The role requires MFA and none is enrolled: only the enrollment flow accepts this session. */
      readonly mfaSetupRequired: boolean;
    };

const loginUserColumns = {
  id: users.id,
  email: users.email,
  fullName: users.fullName,
  passwordHash: users.passwordHash,
  isActive: users.isActive,
  mustChangePassword: users.mustChangePassword,
  mfaEnabled: users.mfaEnabled,
};

type LoginUserRow = {
  readonly id: string;
  readonly email: string;
  readonly fullName: string;
  readonly passwordHash: string;
  readonly isActive: boolean;
  readonly mustChangePassword: boolean;
  readonly mfaEnabled: boolean;
};

// Verified when no account matches, so response time does not reveal which users exist.
let decoyHash: Promise<string> | null = null;
function getDecoyHash(): Promise<string> {
  decoyHash ??= hashPassword("decoy-password-never-matches");
  return decoyHash;
}

interface FoundLoginUser {
  readonly user: LoginUserRow | undefined;
  /** Resolved from the caller's own (locked) session rather than from a typed identifier. */
  readonly viaCurrentSession: boolean;
}

async function findLoginUser(
  db: AppDatabase,
  input: PasswordLoginInput,
  currentSessionToken: string,
): Promise<FoundLoginUser | "SESSION_EXPIRED"> {
  if (input.identifier.length === 0 && input.unlockCurrentSession) {
    const currentActor = await getSessionActor(currentSessionToken, {
      db,
      includeLocked: true,
      includePendingPasswordChange: true,
      includePendingMfaEnrollment: true,
    });
    if (currentActor === null) {
      return "SESSION_EXPIRED";
    }
    const [sessionUser] = await db
      .select(loginUserColumns)
      .from(users)
      .where(eq(users.id, currentActor.userId))
      .limit(1);
    return { user: sessionUser, viaCurrentSession: true };
  }

  return { user: await findUserByIdentifier(db, input.identifier), viaCurrentSession: false };
}

async function findUserByIdentifier(db: AppDatabase, identifier: string): Promise<LoginUserRow | undefined> {

  if (identifier.includes("@")) {
    const [exactMatch] = await db
      .select(loginUserColumns)
      .from(users)
      .where(sql`lower(${users.email}) = ${identifier}`)
      .limit(1);
    return exactMatch;
  }

  const defaultDomainEmail = `${identifier}@${DEFAULT_USERNAME_DOMAIN}`;
  const candidates = await db
    .select(loginUserColumns)
    .from(users)
    .where(
      or(
        sql`lower(${users.email}) = ${defaultDomainEmail}`,
        sql`split_part(lower(${users.email}), '@', 1) = ${identifier}`,
      ),
    );

  const activeCandidates = candidates.filter((candidate) => candidate.isActive);
  if (activeCandidates.length === 1) {
    return activeCandidates[0];
  }
  if (activeCandidates.length > 1) {
    return activeCandidates.find((candidate) => candidate.email.toLowerCase() === defaultDomainEmail);
  }
  return candidates.length === 1 ? candidates[0] : undefined;
}

type SecondFactorResult = "VERIFIED" | "MFA_REQUIRED" | "MFA_INVALID" | { readonly retryAfterSeconds: number };

async function checkSecondFactor(
  userRow: LoginUserRow,
  input: PasswordLoginInput,
  clientMeta: RequestClientMetadata,
  deps: MfaDependencies,
): Promise<SecondFactorResult> {
  const subject = { actorId: userRow.id, actorRole: null, clientMeta };
  try {
    if (input.totpCode !== undefined) {
      await assertValidTotp(subject, input.totpCode, "login", deps);
      return "VERIFIED";
    }
    if (input.recoveryCode !== undefined) {
      return (await redeemRecoveryCode(subject, input.recoveryCode, deps)) === null ? "MFA_INVALID" : "VERIFIED";
    }
    return "MFA_REQUIRED";
  } catch (error: unknown) {
    if (error instanceof MfaError && error.code === "MFA_RATE_LIMITED") {
      return { retryAfterSeconds: error.retryAfterSeconds };
    }
    if (error instanceof MfaError && error.code === "MFA_CODE_INVALID") {
      return "MFA_INVALID";
    }
    throw error;
  }
}

/**
 * Authenticates a staff member by password and, when enrolled, a TOTP or recovery code.
 * On success the previous session (including a locked one) is revoked and a new one is
 * opened, atomically with the `LOGIN_SUCCESS` audit. Unlocking one's own locked session
 * skips the second factor: that session already passed it.
 */
export async function loginWithPassword(
  input: PasswordLoginInput,
  context: PasswordLoginContext,
  deps: MfaDependencies = defaultMfaDependencies(),
): Promise<PasswordLoginOutcome> {
  const { db } = deps;
  const { ipAddress, userAgent } = context.clientMeta;

  const found = await findLoginUser(db, input, context.currentSessionToken);
  if (found === "SESSION_EXPIRED") {
    return { kind: "SESSION_EXPIRED" };
  }
  const userRow = found.user;

  const canAuthenticate = userRow !== undefined && userRow.isActive;
  const verified = await verifyPassword(
    input.password,
    canAuthenticate ? userRow.passwordHash : await getDecoyHash(),
  );

  if (userRow === undefined || !userRow.isActive || !verified) {
    await recordAuditEvent(db, {
      actorId: userRow?.id ?? null,
      action: "LOGIN_FAILED",
      resourceType: "auth",
      ipAddress,
      userAgent,
      metadata: {
        reason:
          userRow === undefined ? "user_not_found" : !userRow.isActive ? "user_inactive" : "invalid_password",
      },
    });
    return { kind: "INVALID_CREDENTIALS" };
  }

  if (userRow.mfaEnabled && !found.viaCurrentSession) {
    const secondFactor = await checkSecondFactor(userRow, input, context.clientMeta, deps);
    if (typeof secondFactor === "object") {
      return { kind: "MFA_RATE_LIMITED", retryAfterSeconds: secondFactor.retryAfterSeconds };
    }
    if (secondFactor !== "VERIFIED") {
      return { kind: secondFactor };
    }
  }

  const [roleRows, professionalRows] = await Promise.all([
    db.select({ role: userRoles.role }).from(userRoles).where(eq(userRoles.userId, userRow.id)),
    db
      .select({
        id: professionals.id,
        councilType: professionals.councilType,
        councilNumber: professionals.councilNumber,
        isActive: professionals.isActive,
      })
      .from(professionals)
      .where(eq(professionals.userId, userRow.id))
      .limit(1),
  ]);

  const roles = roleRows.map((row) => row.role);
  if (roles.length === 0) {
    await recordAuditEvent(db, {
      actorId: userRow.id,
      action: "LOGIN_FAILED",
      resourceType: "auth",
      ipAddress,
      userAgent,
      metadata: { reason: "no_assigned_roles" },
    });
    return { kind: "NO_ROLES" };
  }

  const mfaSetupRequired = !userRow.mfaEnabled && isMfaRequiredForRoles(roles);
  const session = await db.transaction(async (tx) => {
    // Rotate: the session being replaced (including a locked one) must not stay usable.
    await revokeSession(context.currentSessionToken, tx);
    const created = await createSession(userRow.id, ipAddress, userAgent, tx);
    await tx
      .update(users)
      .set({ lastLoginAt: new Date(), updatedAt: new Date() })
      .where(eq(users.id, userRow.id));
    await recordAuditEvent(tx, {
      actorId: userRow.id,
      actorRole: roles[0] ?? null,
      action: "LOGIN_SUCCESS",
      resourceType: "session",
      resourceId: created.sessionId,
      ipAddress,
      userAgent,
      metadata: { roles, mfa: userRow.mfaEnabled ? "verified" : mfaSetupRequired ? "setup_required" : "not_enrolled" },
    });
    return created;
  });

  const professional = professionalRows[0];
  return {
    kind: "SUCCESS",
    session,
    mustChangePassword: userRow.mustChangePassword,
    mfaSetupRequired,
    actor: {
      userId: userRow.id,
      email: userRow.email,
      fullName: userRow.fullName,
      roles,
      isActive: userRow.isActive,
      professionalId: professional?.id ?? null,
      councilType: professional?.councilType ?? null,
      councilNumber: professional?.councilNumber ?? null,
      ...(professional !== undefined ? { councilActive: professional.isActive } : {}),
    },
  };
}
