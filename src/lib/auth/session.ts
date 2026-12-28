import { createHash, randomBytes } from "node:crypto";
import { isIP } from "node:net";
import { and, eq, gt, isNull } from "drizzle-orm";
import { getPlatformDb } from "@/db";
import type { PlatformDb } from "@/db";
import { parseClinicId } from "@/db/clinic-id";
import type { ClinicId } from "@/db/clinic-id";
import { sessions, users } from "@/db/schema";
import { createTenantScope } from "@/db/tenant-scope";
import type { TenantTx } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import type { DbOrTx } from "@/lib/audit/audit-service";
import { listUserClinics, resolveClinicActorProfile } from "@/lib/auth/clinic-membership";
import type { ClinicMembership } from "@/lib/auth/clinic-membership";
import { isMfaRequired } from "@/lib/auth/mfa/mfa-policy";
import { hasAcceptedPlatformTerms } from "@/lib/auth/platform-terms";
import type { AuthActor, Role } from "@/lib/auth/roles";
import { CURRENT_PLATFORM_TERMS_VERSION } from "@/lib/privacy/platform-terms-content";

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
 * the opaque token in PostgreSQL. `activeClinicId` is the clinic it starts in, or `null`
 * while a user with several clinics still has to pick one.
 */
export async function createSession(
  userId: string,
  ipAddress: string | null = null,
  userAgent: string | null = null,
  dbOrTx: DbOrTx = getPlatformDb(),
  activeClinicId: ClinicId | null = null,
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
    activeClinicId,
  });

  return {
    sessionId,
    token,
    expiresAt,
  };
}

/** The account behind a live session, before any clinic is taken into account. */
export interface SessionIdentity {
  readonly sessionId: string;
  readonly userId: string;
  /** The account holder's name, as the app header's account menu shows it. */
  readonly fullName: string;
  readonly mfaEnabled: boolean;
  /** The account must keep a second factor whatever its roles (it spans several clinics). */
  readonly mfaRequired: boolean;
  readonly activeClinicId: ClinicId | null;
}

export interface SessionLookupOptions {
  readonly includeLocked?: boolean;
  /** Only the password change flow may act on a session that still owes a new password. */
  readonly includePendingPasswordChange?: boolean;
  readonly db?: PlatformDb;
}

/**
 * Resolves a token to its live session and active account. Returns `null` if the token is
 * missing, expired, revoked, belongs to an inactive account, or, unless the caller opts in,
 * is locked or still owes a new password.
 */
export async function findSessionIdentity(
  token: string,
  options: SessionLookupOptions = {},
): Promise<SessionIdentity | null> {
  if (token.trim().length === 0) {
    return null;
  }

  const db = options.db ?? getPlatformDb();
  const [row] = await db
    .select({
      sessionId: sessions.id,
      userId: users.id,
      fullName: users.fullName,
      mfaEnabled: users.mfaEnabled,
      mfaRequired: users.mfaRequired,
      activeClinicId: sessions.activeClinicId,
    })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(
      and(
        eq(sessions.tokenHash, hashSessionToken(token)),
        isNull(sessions.revokedAt),
        options.includeLocked === true ? undefined : isNull(sessions.lockedAt),
        gt(sessions.expiresAt, new Date()),
        eq(users.isActive, true),
        options.includePendingPasswordChange === true
          ? undefined
          : eq(users.mustChangePassword, false),
      ),
    )
    .limit(1);

  if (row === undefined) {
    return null;
  }
  return {
    sessionId: row.sessionId,
    userId: row.userId,
    fullName: row.fullName,
    mfaEnabled: row.mfaEnabled,
    mfaRequired: row.mfaRequired,
    activeClinicId: row.activeClinicId === null ? null : parseClinicId(row.activeClinicId),
  };
}

/**
 * What a session may do right now (spec 02, D3; LGPD ticket 6):
 * - `ACTIVE`: it works in `clinic`, with the roles and professional profile it holds there.
 * - `TERMS_ACCEPTANCE_REQUIRED`: the account has not accepted the current version of the Platform
 *   Terms of Use. Only the acceptance flow, forced password change, logout and `/api/auth/me`
 *   opt in to such a session (`includePendingTermsAcceptance`).
 * - `NO_CLINIC`: no clinic chosen yet, or the active clinic was suspended or the membership
 *   removed; the API answers 409 and pages send the user to the clinic picker.
 * - `MFA_ENROLLMENT_REQUIRED`: the account owes a second factor it has not enrolled, because the
 *   roles held in the active clinic demand one or because the account-wide mandate
 *   (`mfa_required`) stands while no clinic is chosen. Only the enrollment flow, the clinic picker
 *   and the forced password change opt in to such a session (`includePendingMfaEnrollment`).
 */
export type SessionContext =
  | { readonly kind: "UNAUTHENTICATED" }
  | {
      readonly kind: "TERMS_ACCEPTANCE_REQUIRED";
      readonly identity: SessionIdentity;
    }
  | {
      readonly kind: "NO_CLINIC";
      readonly identity: SessionIdentity;
      readonly clinics: readonly ClinicMembership[];
    }
  | {
      readonly kind: "MFA_ENROLLMENT_REQUIRED";
      readonly identity: SessionIdentity;
      readonly clinics: readonly ClinicMembership[];
    }
  | {
      readonly kind: "ACTIVE";
      readonly identity: SessionIdentity;
      readonly actor: AuthActor;
      readonly clinic: ClinicMembership;
      readonly clinics: readonly ClinicMembership[];
    };

/** What a caller that opts in to a session owing a second factor gets: never `MFA_ENROLLMENT_REQUIRED`. */
export type SessionContextWithPendingMfa = Exclude<
  SessionContext,
  { readonly kind: "MFA_ENROLLMENT_REQUIRED" }
>;

/** What a caller that opts in to pending terms acceptance gets: never `TERMS_ACCEPTANCE_REQUIRED`. */
export type SessionContextWithPendingTerms = Exclude<
  SessionContext,
  { readonly kind: "TERMS_ACCEPTANCE_REQUIRED" }
>;

/** What a caller opting in to both pending MFA enrollment and pending terms acceptance gets. */
export type SessionContextWithPendingMfaAndTerms = Exclude<
  SessionContext,
  { readonly kind: "MFA_ENROLLMENT_REQUIRED" | "TERMS_ACCEPTANCE_REQUIRED" }
>;

export type SessionContextOptions = SessionLookupOptions & {
  /** Only the MFA enrollment flow may act on a session of a role that must enroll first. */
  readonly includePendingMfaEnrollment?: boolean;
  /** Only the terms acceptance flow, password change, logout and `/api/auth/me` opt in. */
  readonly includePendingTermsAcceptance?: boolean;
  /** Required Terms version; defaults to {@link CURRENT_PLATFORM_TERMS_VERSION}. */
  readonly requiredTermsVersion?: string;
};

/** Resolves a session and its active clinic; see {@link SessionContext}. */
export async function resolveSessionContext(
  token: string,
  options: SessionContextOptions & {
    readonly includePendingMfaEnrollment: true;
    readonly includePendingTermsAcceptance: true;
  },
): Promise<SessionContextWithPendingMfaAndTerms>;
export async function resolveSessionContext(
  token: string,
  options: SessionContextOptions & { readonly includePendingMfaEnrollment: true },
): Promise<SessionContextWithPendingMfa>;
export async function resolveSessionContext(
  token: string,
  options: SessionContextOptions & { readonly includePendingTermsAcceptance: true },
): Promise<SessionContextWithPendingTerms>;
export async function resolveSessionContext(
  token: string,
  options?: SessionContextOptions,
): Promise<SessionContext>;
export async function resolveSessionContext(
  token: string,
  options: SessionContextOptions = {},
): Promise<SessionContext> {
  const db = options.db ?? getPlatformDb();
  const identity = await findSessionIdentity(token, { ...options, db });
  if (identity === null) {
    return { kind: "UNAUTHENTICATED" };
  }

  const requiredTermsVersion = options.requiredTermsVersion ?? CURRENT_PLATFORM_TERMS_VERSION;
  if (
    options.includePendingTermsAcceptance !== true &&
    !(await hasAcceptedPlatformTerms(db, identity.userId, requiredTermsVersion))
  ) {
    return { kind: "TERMS_ACCEPTANCE_REQUIRED", identity };
  }

  const clinics = await listUserClinics(db, identity.userId);
  const clinic = clinics.find((candidate) => candidate.clinicId === identity.activeClinicId);
  const profile =
    clinic === undefined
      ? null
      : await resolveClinicActorProfile(db, identity.userId, clinic.clinicId);
  const holdsPending = options.includePendingMfaEnrollment === true;
  if (clinic === undefined || profile === null) {
    // The account-wide mandate applies before a clinic is chosen too, so the session cannot act
    // (accept another clinic's code) until it enrols. Enrolling needs a clinic: an account with
    // none yet may still accept its first invitation, and enrols in that clinic right after.
    const owesFactor = identity.mfaRequired && !identity.mfaEnabled && clinics.length > 0;
    return owesFactor && !holdsPending
      ? { kind: "MFA_ENROLLMENT_REQUIRED", identity, clinics }
      : { kind: "NO_CLINIC", identity, clinics };
  }

  const actor: AuthActor = { ...profile, isActive: true };
  const mustEnroll = !identity.mfaEnabled && isMfaRequired(identity, actor.roles);
  return mustEnroll && !holdsPending
    ? { kind: "MFA_ENROLLMENT_REQUIRED", identity, clinics }
    : { kind: "ACTIVE", identity, actor, clinic, clinics };
}

/**
 * Resolves an opaque session token to the `AuthActor` of its active clinic: roles and
 * professional profile come from that clinic only. Returns `null` without a live session or a
 * usable active clinic and, unless the caller opts in, while the user still owes a new password
 * or a mandatory second factor.
 */
export async function getSessionActor(
  token: string,
  options: SessionContextOptions = {},
): Promise<AuthActor | null> {
  const context = await resolveSessionContext(token, options);
  return context.kind === "ACTIVE" ? context.actor : null;
}

export type ClinicSelectionOutcome =
  | { readonly kind: "UNAUTHENTICATED" }
  /** The account must accept the current Platform Terms of Use before choosing a clinic. */
  | { readonly kind: "TERMS_ACCEPTANCE_REQUIRED" }
  /** Not an active clinic of this user; the same answer whether or not the clinic exists. */
  | { readonly kind: "CLINIC_NOT_AVAILABLE" }
  | {
      readonly kind: "SELECTED";
      readonly clinic: ClinicMembership;
      readonly actor: AuthActor;
      /** The roles held in this clinic demand a second factor the account has not enrolled. */
      readonly mfaSetupRequired: boolean;
    };

/**
 * Makes `clinicId` the active clinic of the session behind `token`, without rotating the
 * token, and audits `CLINIC_SELECTED` in that clinic (spec 02, D3).
 */
export async function selectActiveClinic(
  token: string,
  clinicId: string,
  clientMeta: RequestClientMetadata,
  db: PlatformDb = getPlatformDb(),
): Promise<ClinicSelectionOutcome> {
  const identity = await findSessionIdentity(token, { db });
  if (identity === null) {
    return { kind: "UNAUTHENTICATED" };
  }
  if (!(await hasAcceptedPlatformTerms(db, identity.userId))) {
    return { kind: "TERMS_ACCEPTANCE_REQUIRED" };
  }

  const clinic = (await listUserClinics(db, identity.userId)).find(
    (candidate) => candidate.clinicId === clinicId,
  );
  const profile =
    clinic === undefined
      ? null
      : await resolveClinicActorProfile(db, identity.userId, clinic.clinicId);
  if (clinic === undefined || profile === null) {
    return { kind: "CLINIC_NOT_AVAILABLE" };
  }

  await createTenantScope(clinic.clinicId, db).run(async (tx) => {
    await tx
      .update(sessions)
      .set({ activeClinicId: clinic.clinicId })
      .where(eq(sessions.id, identity.sessionId));
    await recordClinicSelected(tx, identity, profile.roles, clientMeta, "picker");
  });

  return {
    kind: "SELECTED",
    clinic,
    actor: { ...profile, isActive: true },
    mfaSetupRequired: !identity.mfaEnabled && isMfaRequired(identity, profile.roles),
  };
}

/**
 * Audits that a session entered a clinic. `tx` belongs to that clinic's TenantScope, so the
 * event lands in the destination clinic's audit trail.
 */
export async function recordClinicSelected(
  tx: TenantTx,
  session: { readonly sessionId: string; readonly userId: string },
  roles: readonly Role[],
  clientMeta: RequestClientMetadata,
  via: "login" | "picker" | "invitation",
): Promise<void> {
  await recordAuditEvent(tx, {
    actorId: session.userId,
    actorRole: roles[0] ?? null,
    action: "CLINIC_SELECTED",
    resourceType: "session",
    resourceId: session.sessionId,
    ipAddress: clientMeta.ipAddress,
    userAgent: clientMeta.userAgent,
    metadata: { via },
  });
}

/**
 * Revokes an active session matching `token` by setting `revoked_at`.
 * Returns `true` if an active session was revoked, `false` otherwise.
 */
export async function revokeSession(
  token: string,
  dbOrTx: DbOrTx = getPlatformDb(),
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
  db: PlatformDb = getPlatformDb(),
): Promise<boolean> {
  const context = await resolveSessionContext(token, { db });
  if (context.kind !== "ACTIVE") {
    return false;
  }
  const { actor } = context;

  await createTenantScope(context.clinic.clinicId, db).run(async (tx) => {
    await tx
      .update(sessions)
      .set({ lockedAt: new Date() })
      .where(eq(sessions.id, context.identity.sessionId));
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
