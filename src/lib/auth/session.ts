import { createHash, randomBytes } from "node:crypto";
import { isIP } from "node:net";
import { and, eq, gt, isNull } from "drizzle-orm";
import { cookies } from "next/headers";
import { getDb } from "@/db";
import type { AppDatabase } from "@/db";
import { professionals, sessions, userRoles, users } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import type { DbOrTx } from "@/lib/audit/audit-service";
import { isMfaRequiredForRoles } from "@/lib/auth/mfa/mfa-policy";
import { councilTypeSchema } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";

export const SESSION_COOKIE_NAME = "cc_session";
export const SESSION_TTL_SECONDS = 60 * 60 * 12; // 12 hours
const SESSION_TOKEN_BYTES = 32;
const MAX_USER_AGENT_LENGTH = 512;

export interface CreatedSession {
  readonly sessionId: string;
  readonly token: string;
  readonly expiresAt: Date;
}

export interface RequestClientMetadata {
  readonly ipAddress: string | null;
  readonly userAgent: string | null;
}

/**
 * Hashes an opaque session token with SHA-256 (64 lowercase hex characters)
 * for storage in `sessions.token_hash`.
 */
export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

/**
 * Generates a cryptographically strong 256-bit opaque session token encoded as base64url.
 */
function generateOpaqueSessionToken(): string {
  return randomBytes(SESSION_TOKEN_BYTES).toString("base64url");
}

/**
 * Extracts validated IP address (compatible with PostgreSQL `inet`) and bounded User-Agent
 * from incoming HTTP request headers.
 */
export function extractRequestClientMetadata(headers: Headers): RequestClientMetadata {
  const forwardedFor = headers.get("x-forwarded-for");
  const realIp = headers.get("x-real-ip");
  // The last X-Forwarded-For hop is the one appended by our reverse proxy; earlier
  // entries are supplied by the client and can be forged to evade rate limits.
  const rawCandidate =
    forwardedFor !== null ? forwardedFor.split(",").at(-1)?.trim() : realIp?.trim();

  const ipAddress =
    rawCandidate !== undefined && rawCandidate.length > 0 && isIP(rawCandidate) !== 0
      ? rawCandidate
      : null;

  const rawUserAgent = headers.get("user-agent")?.trim();
  const userAgent =
    rawUserAgent !== undefined && rawUserAgent.length > 0
      ? rawUserAgent.slice(0, MAX_USER_AGENT_LENGTH)
      : null;

  return { ipAddress, userAgent };
}

/**
 * Returns secure cookie attributes for the `cc_session` HttpOnly cookie.
 */
export function getSessionCookieOptions(expiresAt: Date): {
  readonly httpOnly: true;
  readonly sameSite: "lax";
  readonly secure: boolean;
  readonly path: "/";
  readonly expires: Date;
} {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  };
}

/**
 * Returns cookie attributes that immediately expire and clear `cc_session`.
 */
export function getClearSessionCookieOptions(): {
  readonly httpOnly: true;
  readonly sameSite: "lax";
  readonly secure: boolean;
  readonly path: "/";
  readonly maxAge: 0;
  readonly expires: Date;
} {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 0,
    expires: new Date(0),
  };
}

/**
 * Creates a new persisted session for `userId`, storing only the SHA-256 hash of
 * the opaque token in PostgreSQL.
 */
export async function createSession(
  userId: string,
  ipAddress: string | null = null,
  userAgent: string | null = null,
  dbOrTx: DbOrTx = getDb(),
): Promise<CreatedSession> {
  const sessionId = generateUuidV7();
  const token = generateOpaqueSessionToken();
  const tokenHash = hashSessionToken(token);
  const expiresAt = new Date(Date.now() + SESSION_TTL_SECONDS * 1000);

  const normalizedIp =
    ipAddress !== null && ipAddress.trim().length > 0 && isIP(ipAddress.trim()) !== 0
      ? ipAddress.trim()
      : null;

  const normalizedUserAgent =
    userAgent !== null && userAgent.trim().length > 0
      ? userAgent.trim().slice(0, MAX_USER_AGENT_LENGTH)
      : null;

  await dbOrTx.insert(sessions).values({
    id: sessionId,
    userId,
    tokenHash,
    ipAddress: normalizedIp,
    userAgent: normalizedUserAgent,
    expiresAt,
  });

  return {
    sessionId,
    token,
    expiresAt,
  };
}

/**
 * Resolves an opaque session token to an authenticated `AuthActor` by loading
 * the active session, `users`, `user_roles`, and optional `professionals` row.
 * Returns `null` if the token is missing, expired, revoked, or belongs to an inactive user,
 * and, unless the caller opts in, while the user still owes a new password or a
 * mandatory second factor.
 */
export async function getSessionActor(
  token: string,
  options: {
    readonly includeLocked?: boolean;
    /** Only the password change flow may act on a session that still owes a new password. */
    readonly includePendingPasswordChange?: boolean;
    /** Only the MFA enrollment flow may act on a session of a role that must enroll first. */
    readonly includePendingMfaEnrollment?: boolean;
    readonly db?: AppDatabase;
  } = {},
): Promise<AuthActor | null> {
  if (token.trim().length === 0) {
    return null;
  }

  const db = options.db ?? getDb();
  const tokenHash = hashSessionToken(token);
  const now = new Date();

  const [sessionRow] = await db
    .select({
      userId: users.id,
      userIsActive: users.isActive,
      mfaEnabled: users.mfaEnabled,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(
      and(
        eq(sessions.tokenHash, tokenHash),
        isNull(sessions.revokedAt),
        options.includeLocked === true ? undefined : isNull(sessions.lockedAt),
        gt(sessions.expiresAt, now),
        eq(users.isActive, true),
        options.includePendingPasswordChange === true
          ? undefined
          : eq(users.mustChangePassword, false),
      ),
    )
    .limit(1);

  if (sessionRow === undefined) {
    return null;
  }

  const [roleRows, professionalRows] = await Promise.all([
    db
      .select({ role: userRoles.role })
      .from(userRoles)
      .where(eq(userRoles.userId, sessionRow.userId)),
    db
      .select({
        id: professionals.id,
        councilType: professionals.councilType,
        councilNumber: professionals.councilNumber,
        isActive: professionals.isActive,
      })
      .from(professionals)
      .where(eq(professionals.userId, sessionRow.userId))
      .limit(1),
  ]);

  const roles = roleRows.map((row) => row.role);
  if (roles.length === 0) {
    return null;
  }

  if (
    !sessionRow.mfaEnabled &&
    isMfaRequiredForRoles(roles) &&
    options.includePendingMfaEnrollment !== true
  ) {
    return null;
  }

  const professional = professionalRows[0];
  if (professional !== undefined) {
    const parsedCouncilType = councilTypeSchema.safeParse(professional.councilType);
    return {
      userId: sessionRow.userId,
      roles,
      isActive: sessionRow.userIsActive,
      professionalId: professional.id,
      councilType: parsedCouncilType.success ? parsedCouncilType.data : null,
      councilNumber: professional.councilNumber,
      councilActive: professional.isActive,
    };
  }

  return {
    userId: sessionRow.userId,
    roles,
    isActive: sessionRow.userIsActive,
    professionalId: null,
    councilType: null,
    councilNumber: null,
  };
}

/**
 * Revokes an active session matching `token` by setting `revoked_at`.
 * Returns `true` if an active session was revoked, `false` otherwise.
 */
export async function revokeSession(
  token: string,
  dbOrTx: DbOrTx = getDb(),
): Promise<boolean> {
  if (token.trim().length === 0) {
    return false;
  }

  const tokenHash = hashSessionToken(token);
  const revoked = await dbOrTx
    .update(sessions)
    .set({ revokedAt: new Date() })
    .where(and(eq(sessions.tokenHash, tokenHash), isNull(sessions.revokedAt)))
    .returning({ id: sessions.id });

  return revoked.length > 0;
}

/**
 * Locks the screen server-side: the session stops authorizing requests until the
 * user re-enters their password, so reloading the page cannot bypass the lock.
 */
export async function lockSession(
  token: string,
  clientMeta: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<boolean> {
  const actor = await getSessionActor(token, { db });
  if (actor === null) {
    return false;
  }

  await db.transaction(async (tx) => {
    await tx
      .update(sessions)
      .set({ lockedAt: new Date() })
      .where(eq(sessions.tokenHash, hashSessionToken(token)));
    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: actor.roles[0] ?? null,
      action: "SESSION_LOCKED",
      resourceType: "session",
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
    });
  });

  return true;
}

/**
 * Reads the `cc_session` HttpOnly cookie from the current Next.js request
 * and resolves the authenticated `AuthActor` (or `null` if unauthenticated).
 */
export async function getCurrentActor(): Promise<AuthActor | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (token === undefined || token.trim().length === 0) {
    return null;
  }

  return getSessionActor(token);
}
