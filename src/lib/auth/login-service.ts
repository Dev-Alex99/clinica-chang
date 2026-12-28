import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { platformTransaction } from "@/db";
import type { PlatformDb, PlatformTx } from "@/db";
import type { ClinicId } from "@/db/clinic-id";
import { users } from "@/db/schema";
import { createTenantScope } from "@/db/tenant-scope";
import { recordPlatformAuditEvent } from "@/lib/audit/audit-service";
import { listUserClinics, resolveClinicActorProfile } from "@/lib/auth/clinic-membership";
import type { ClinicMembership } from "@/lib/auth/clinic-membership";
import {
  assertValidTotp,
  defaultMfaDependencies,
  MfaError,
  redeemRecoveryCode,
} from "@/lib/auth/mfa/mfa-service";
import type { MfaDependencies } from "@/lib/auth/mfa/mfa-service";
import { isMfaRequired } from "@/lib/auth/mfa/mfa-policy";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import { hasAcceptedPlatformTerms } from "@/lib/auth/platform-terms";
import type { Role } from "@/lib/auth/roles";
import {
  createSession,
  findSessionIdentity,
  recordClinicSelected,
  revokeSession,
} from "@/lib/auth/session";
import type { CreatedSession, RequestClientMetadata } from "@/lib/auth/session";
import {
  rememberDevice,
  redeemRememberedDevice,
} from "@/lib/auth/remembered-devices/remembered-device-service";
import type { RememberedDeviceGrant } from "@/lib/auth/remembered-devices/remembered-device-service";

export const loginBodySchema = z
  .object({
    identifier: z.string().trim().min(1).max(255).optional(),
    email: z.string().trim().min(1).max(255).optional(),
    unlockCurrentSession: z.boolean().optional(),
    password: z.string().min(1, "Senha obrigatória."),
    totpCode: z.string().trim().min(1).max(16).optional(),
    recoveryCode: z.string().trim().min(1).max(32).optional(),
    /** "Lembrar este dispositivo por 30 dias", sent with the second-factor code. */
    rememberDevice: z.boolean().optional(),
    /** Clinic of the tab that signs in again; kept when the user still belongs to it. */
    clinicId: z.string().uuid().optional(),
  })
  .refine(
    (value) =>
      (value.identifier !== undefined && value.identifier.length > 0) ||
      (value.email !== undefined && value.email.length > 0) ||
      value.unlockCurrentSession === true,
    { message: "Informe um e-mail válido." },
  );

export interface PasswordLoginInput {
  /** User name or e-mail, already trimmed and lowercased; empty when unlocking. */
  readonly identifier: string;
  readonly password: string;
  /** Re-enter the password of the current (locked) session instead of naming a user. */
  readonly unlockCurrentSession: boolean;
  readonly totpCode?: string;
  readonly recoveryCode?: string;
  /** Remember this browser for 30 days once its code is accepted. */
  readonly rememberDevice?: boolean;
  /** Preferred active clinic (the tab that signs in again); ignored unless the user belongs to it. */
  readonly clinicId?: string;
}

export interface PasswordLoginContext {
  /** Token of the session being replaced, if any; it is revoked on success. */
  readonly currentSessionToken: string;
  readonly clientMeta: RequestClientMetadata;
  /** Cookie of a browser remembered at an earlier login; it may stand in for the second factor. */
  readonly rememberedDeviceToken?: string;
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
      /** Roles and professional profile come from `clinic`; without a clinic the roles are empty. */
      readonly actor: LoggedInActor;
      /** Clinic the session starts in; `null` while a user with several clinics has to pick one. */
      readonly clinic: ClinicMembership | null;
      readonly clinics: readonly ClinicMembership[];
      readonly mustChangePassword: boolean;
      /** The account has not yet accepted the current Platform Terms of Use version. */
      readonly termsAcceptanceRequired: boolean;
      /** The role requires MFA and none is enrolled: only the enrollment flow accepts this session. */
      readonly mfaSetupRequired: boolean;
      /** Set when this login asked to remember the browser: the cookie to store. */
      readonly rememberedDevice: RememberedDeviceGrant | null;
    };

const loginUserColumns = {
  id: users.id,
  email: users.email,
  fullName: users.fullName,
  passwordHash: users.passwordHash,
  isActive: users.isActive,
  mustChangePassword: users.mustChangePassword,
  mfaEnabled: users.mfaEnabled,
  mfaRequired: users.mfaRequired,
  mfaSecretEnc: users.mfaSecretEnc,
};

type LoginUserRow = {
  readonly id: string;
  readonly email: string;
  readonly fullName: string;
  readonly passwordHash: string;
  readonly isActive: boolean;
  readonly mustChangePassword: boolean;
  readonly mfaEnabled: boolean;
  readonly mfaRequired: boolean;
  readonly mfaSecretEnc: Buffer | null;
};

const pendingInvitationRowSchema = z.object({ pending: z.boolean() });

/**
 * An account without any clinic may still sign in to accept an invitation it holds (a new account
 * created by "Adicionar membro"); otherwise it has nothing to do here (spec 02, D3 and ticket 14).
 */
async function hasPendingInvitation(db: PlatformDb, userId: string, now: Date): Promise<boolean> {
  const result = await db.execute(
    sql`SELECT account_has_pending_invitation(${userId}::uuid, ${now.toISOString()}::timestamptz) AS pending`,
  );
  return pendingInvitationRowSchema.parse(result.rows[0]).pending;
}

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
  /** Clinic the unlocked session was working in; the new session stays there. */
  readonly currentClinicId: ClinicId | null;
}

async function findLoginUser(
  db: PlatformDb,
  input: PasswordLoginInput,
  currentSessionToken: string,
): Promise<FoundLoginUser | "SESSION_EXPIRED"> {
  if (input.identifier.length === 0 && input.unlockCurrentSession) {
    const current = await findSessionIdentity(currentSessionToken, {
      db,
      includeLocked: true,
      includePendingPasswordChange: true,
    });
    if (current === null) {
      return "SESSION_EXPIRED";
    }
    const [sessionUser] = await db
      .select(loginUserColumns)
      .from(users)
      .where(eq(users.id, current.userId))
      .limit(1);
    return { user: sessionUser, viaCurrentSession: true, currentClinicId: current.activeClinicId };
  }

  return {
    user: await findUserByIdentifier(db, input.identifier),
    viaCurrentSession: false,
    currentClinicId: null,
  };
}

async function findUserByIdentifier(
  db: PlatformDb,
  identifier: string,
): Promise<LoginUserRow | undefined> {
  // Only the full e-mail signs in: a bare user name matches no account. Matching the local part
  // of an e-mail would be ambiguous across clinics and would let anyone probe for accounts
  // (spec 02, D2), and the platform has no default domain (spec 05, D-E).
  const [exactMatch] = await db
    .select(loginUserColumns)
    .from(users)
    .where(sql`lower(${users.email}) = ${identifier}`)
    .limit(1);
  return exactMatch;
}

type SecondFactorResult =
  "VERIFIED" | "MFA_REQUIRED" | "MFA_INVALID" | { readonly retryAfterSeconds: number };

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
      return (await redeemRecoveryCode(subject, input.recoveryCode, deps)) === null
        ? "MFA_INVALID"
        : "VERIFIED";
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

type SecondFactorOutcome =
  | {
      readonly kind: "PASSED";
      /** How the second factor was passed; `null` when the account has none. */
      readonly mfa: "code" | "remembered_device" | "unlocked_session" | null;
    }
  | Extract<PasswordLoginOutcome, { kind: "MFA_REQUIRED" | "MFA_INVALID" | "MFA_RATE_LIMITED" }>;

/**
 * The second factor of an account that has one: a code, or else a browser remembered at an
 * earlier login. Unlocking one's own locked session skips it: that session already passed it.
 */
async function passSecondFactor(
  userRow: LoginUserRow,
  input: PasswordLoginInput,
  context: PasswordLoginContext,
  viaCurrentSession: boolean,
  deps: MfaDependencies,
): Promise<SecondFactorOutcome> {
  if (!userRow.mfaEnabled) {
    return { kind: "PASSED", mfa: null };
  }
  if (viaCurrentSession) {
    return { kind: "PASSED", mfa: "unlocked_session" };
  }
  const codeSent = input.totpCode !== undefined || input.recoveryCode !== undefined;
  if (
    !codeSent &&
    (await redeemRememberedDevice(
      deps.db,
      userRow.id,
      context.rememberedDeviceToken ?? "",
      context.clientMeta,
      deps.clock(),
    ))
  ) {
    return { kind: "PASSED", mfa: "remembered_device" };
  }
  const result = await checkSecondFactor(userRow, input, context.clientMeta, deps);
  if (typeof result === "object") {
    return { kind: "MFA_RATE_LIMITED", retryAfterSeconds: result.retryAfterSeconds };
  }
  return result === "VERIFIED" ? { kind: "PASSED", mfa: "code" } : { kind: result };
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
    await recordPlatformAuditEvent(db, {
      actorId: userRow?.id ?? null,
      action: "LOGIN_FAILED",
      resourceType: "auth",
      ipAddress,
      userAgent,
      metadata: {
        reason:
          userRow === undefined
            ? "user_not_found"
            : !userRow.isActive
              ? "user_inactive"
              : "invalid_password",
      },
    });
    return { kind: "INVALID_CREDENTIALS" };
  }

  const secondFactor = await passSecondFactor(
    userRow,
    input,
    context,
    found.viaCurrentSession,
    deps,
  );
  if (secondFactor.kind !== "PASSED") {
    return secondFactor;
  }

  const clinics = await listUserClinics(db, userRow.id);
  const activeClinic = pickLoginClinic(clinics, input.clinicId ?? found.currentClinicId);
  const profile =
    activeClinic === null
      ? null
      : await resolveClinicActorProfile(db, userRow.id, activeClinic.clinicId);
  const noClinicToEnter =
    clinics.length === 0 && !(await hasPendingInvitation(db, userRow.id, deps.clock()));
  if (noClinicToEnter || (activeClinic !== null && profile === null)) {
    await recordPlatformAuditEvent(db, {
      actorId: userRow.id,
      action: "LOGIN_FAILED",
      resourceType: "auth",
      ipAddress,
      userAgent,
      metadata: { reason: "no_active_clinic" },
    });
    return { kind: "NO_ROLES" };
  }

  const roles = profile?.roles ?? [];
  const termsAcceptanceRequired = !(await hasAcceptedPlatformTerms(db, userRow.id));
  const mfaSetupRequired = !userRow.mfaEnabled && isMfaRequired(userRow, roles);
  const openSession = async (
    tx: PlatformTx,
  ): Promise<{ created: CreatedSession; device: RememberedDeviceGrant | null }> => {
    // Rotate: the session being replaced (including a locked one) must not stay usable.
    await revokeSession(context.currentSessionToken, tx);
    const created = await createSession(
      userRow.id,
      ipAddress,
      userAgent,
      tx,
      activeClinic?.clinicId ?? null,
    );
    await tx
      .update(users)
      .set({ lastLoginAt: new Date(), updatedAt: new Date() })
      .where(eq(users.id, userRow.id));
    await recordPlatformAuditEvent(tx, {
      actorId: userRow.id,
      actorRole: roles[0] ?? null,
      action: "LOGIN_SUCCESS",
      resourceType: "session",
      resourceId: created.sessionId,
      ipAddress,
      userAgent,
      metadata: {
        roles,
        mfa:
          secondFactor.mfa === "remembered_device"
            ? "remembered_device"
            : userRow.mfaEnabled
              ? "verified"
              : mfaSetupRequired
                ? "setup_required"
                : "not_enrolled",
      },
    });
    const device =
      secondFactor.mfa === "code" && input.rememberDevice === true
        ? await rememberDevice(
            tx,
            { ...userRow, userId: userRow.id },
            context.clientMeta,
            deps.clock(),
          )
        : null;
    return { created, device };
  };
  // The login itself is a platform event (audit_logs.clinic_id NULL). Entering a clinic is that
  // clinic's event, audited inside its scope; the session token is returned only once both exist.
  const { created: session, device } = await platformTransaction(db, openSession);
  if (activeClinic !== null) {
    await createTenantScope(activeClinic.clinicId, db).run((tx) =>
      recordClinicSelected(
        tx,
        { sessionId: session.sessionId, userId: userRow.id },
        roles,
        context.clientMeta,
        "login",
      ),
    );
  }

  return {
    kind: "SUCCESS",
    session,
    mustChangePassword: userRow.mustChangePassword,
    termsAcceptanceRequired,
    mfaSetupRequired,
    rememberedDevice: device,
    clinic: activeClinic,
    clinics,
    actor: {
      userId: userRow.id,
      email: userRow.email,
      fullName: userRow.fullName,
      roles,
      isActive: userRow.isActive,
      professionalId: profile?.professionalId ?? null,
      councilType: profile?.councilType ?? null,
      councilNumber: profile?.councilNumber ?? null,
      ...(profile?.councilActive !== undefined ? { councilActive: profile.councilActive } : {}),
    },
  };
}

/**
 * The clinic a new session starts in: the only one, or the preferred one (the clinic of the tab
 * that signs in again, or of the session being unlocked) when the user still belongs to it.
 * `null` sends a user with several clinics to the picker.
 */
function pickLoginClinic(
  clinics: readonly ClinicMembership[],
  preferredClinicId: string | null | undefined,
): ClinicMembership | null {
  if (clinics.length === 1) {
    return clinics[0] ?? null;
  }
  return clinics.find((clinic) => clinic.clinicId === preferredClinicId) ?? null;
}
