import { and, count, eq, isNull, ne, sql } from "drizzle-orm";
import { toDataURL } from "qrcode";
import { z } from "zod";
import { getPlatformDb, platformTransaction } from "@/db";
import type { AppDatabase, PlatformDb } from "@/db";
import { sessions, userMfaRecoveryCodes, users } from "@/db/schema";
import { recordAuditEvent, recordPlatformAuditEvent } from "@/lib/audit/audit-service";
import type { AuditEventInput } from "@/lib/audit/audit-service";
import { AuthorizationError } from "@/lib/auth/rbac";
import { hasRole } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";
import { hashSessionToken } from "@/lib/auth/session";
import { getPlatformName } from "@/lib/env";
import type { RequestClientMetadata } from "@/lib/auth/session";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { belongsToOtherClinic, clinicRolesOf } from "@/lib/admin/admin-user-access";
import { defaultMfaAttemptLimiter } from "./attempt-limiter";
import type { MfaAttemptLimiter } from "./attempt-limiter";
import { isMfaRequired } from "./mfa-policy";
import { generateRecoveryCodes, hashRecoveryCode } from "./recovery-codes";
import { decryptMfaSecret, encryptMfaSecret } from "./secret-crypto";
import { buildOtpauthUri, encodeBase32, generateTotpSecret, matchTotpStep } from "./totp";

export const mfaCodeSchema = z.object({
  code: z.string().trim().min(1, "Informe o código do aplicativo autenticador.").max(32),
});
export type MfaCodeInput = z.infer<typeof mfaCodeSchema>;

const MFA_ERRORS = {
  MFA_ALREADY_ENABLED: { status: 409, message: "A verificação em duas etapas já está ativa." },
  MFA_ENROLLMENT_NOT_STARTED: {
    status: 409,
    message: "Inicie a configuração da verificação em duas etapas.",
  },
  MFA_NOT_ENABLED: {
    status: 409,
    message: "Ative sua verificação em duas etapas antes de continuar.",
  },
  MFA_CODE_INVALID: { status: 422, message: "Código de verificação inválido." },
  MFA_RESET_SELF: {
    status: 422,
    message:
      "Você não pode redefinir sua própria verificação em duas etapas. Peça a outro administrador.",
  },
  MFA_USER_NOT_FOUND: { status: 404, message: "Usuário não encontrado." },
  MFA_RESET_SHARED_ACCOUNT: {
    status: 409,
    message:
      "Esta conta também pertence a outra clínica. A verificação em duas etapas só pode ser redefinida pelo suporte da plataforma.",
  },
  MFA_RATE_LIMITED: {
    status: 429,
    message: "Muitas tentativas. Aguarde alguns minutos e tente novamente.",
  },
} as const;

export type MfaErrorCode = keyof typeof MFA_ERRORS;

/** Domain error with a safe pt-BR message and the HTTP status it maps to. */
export class MfaError extends Error {
  public readonly code: MfaErrorCode;
  public readonly status: (typeof MFA_ERRORS)[MfaErrorCode]["status"];
  public readonly userMessagePtBr: string;
  public readonly retryAfterSeconds: number;

  constructor(code: MfaErrorCode, retryAfterSeconds = 0) {
    super(code);
    this.name = "MfaError";
    this.code = code;
    this.status = MFA_ERRORS[code].status;
    this.userMessagePtBr = MFA_ERRORS[code].message;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export interface MfaDependencies {
  readonly db: PlatformDb;
  readonly limiter: MfaAttemptLimiter;
  readonly clock: () => Date;
}

export function defaultMfaDependencies(): MfaDependencies {
  return { db: getPlatformDb(), limiter: defaultMfaAttemptLimiter, clock: () => new Date() };
}

type VerificationContext = "login" | "enrollment" | "admin_reset";

interface AuditSubject {
  readonly actorId: string;
  readonly actorRole: string | null;
  readonly clientMeta: RequestClientMetadata;
}

function auditBase(subject: AuditSubject, resourceId: string): Omit<AuditEventInput, "action"> {
  return {
    actorId: subject.actorId,
    actorRole: subject.actorRole,
    resourceType: "users",
    resourceId,
    ipAddress: subject.clientMeta.ipAddress,
    userAgent: subject.clientMeta.userAgent,
  };
}

function actorRoleOf(actor: AuthActor): string | null {
  return actor.activeRole ?? actor.roles[0] ?? null;
}

/** Consumes one attempt from the limiter; throws (and audits) when the user is over the limit. */
async function consumeAttempt(
  subject: AuditSubject,
  context: VerificationContext,
  deps: MfaDependencies,
): Promise<void> {
  const limit = await deps.limiter(subject.actorId);
  if (!limit.allowed) {
    await recordPlatformAuditEvent(deps.db, {
      ...auditBase(subject, subject.actorId),
      action: "MFA_RATE_LIMITED",
      metadata: { context, retryAfterSeconds: limit.retryAfterSeconds },
    });
    throw new MfaError("MFA_RATE_LIMITED", limit.retryAfterSeconds);
  }
}

/**
 * Checks a TOTP code against an encrypted secret and records the matched step,
 * atomically, so the same code is accepted at most once.
 */
async function acceptTotpCode(
  userId: string,
  secretEnvelope: Buffer,
  code: string,
  deps: MfaDependencies,
): Promise<boolean> {
  const step = matchTotpStep(
    decryptMfaSecret(secretEnvelope),
    code,
    Math.floor(deps.clock().getTime() / 1000),
  );
  if (step === null) {
    return false;
  }
  const accepted = await deps.db
    .update(users)
    .set({ mfaLastUsedStep: step })
    .where(
      and(
        eq(users.id, userId),
        // Replay guard: only a step newer than the last accepted one counts.
        sql`(${users.mfaLastUsedStep} IS NULL OR ${users.mfaLastUsedStep} < ${step})`,
      ),
    )
    .returning({ id: users.id });
  return accepted.length > 0;
}

async function loadMfaState(db: PlatformDb, userId: string) {
  const [row] = await db
    .select({
      email: users.email,
      mfaEnabled: users.mfaEnabled,
      mfaSecretEnc: users.mfaSecretEnc,
      mfaRequired: users.mfaRequired,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return row;
}

/**
 * Verifies a TOTP code for an enabled factor, consuming a rate-limit attempt and
 * auditing failures. Throws `MfaError` on rate limit or wrong code.
 */
export async function assertValidTotp(
  subject: AuditSubject,
  code: string,
  context: VerificationContext,
  deps: MfaDependencies,
): Promise<void> {
  await consumeAttempt(subject, context, deps);
  const state = await loadMfaState(deps.db, subject.actorId);
  const valid =
    state?.mfaEnabled === true &&
    state.mfaSecretEnc !== null &&
    (await acceptTotpCode(subject.actorId, state.mfaSecretEnc, code, deps));
  if (!valid) {
    await recordPlatformAuditEvent(deps.db, {
      ...auditBase(subject, subject.actorId),
      action: "MFA_VERIFICATION_FAILED",
      metadata: { context, method: "totp" },
    });
    throw new MfaError("MFA_CODE_INVALID");
  }
}

/**
 * Spends a recovery code, at most once even under concurrent requests.
 * Returns the number of codes left, or `null` when the code is unknown or already used.
 */
export async function redeemRecoveryCode(
  subject: AuditSubject,
  code: string,
  deps: MfaDependencies,
): Promise<number | null> {
  await consumeAttempt(subject, "login", deps);
  return platformTransaction(deps.db, async (tx) => {
    const spent = await tx
      .update(userMfaRecoveryCodes)
      .set({ usedAt: deps.clock() })
      .where(
        and(
          eq(userMfaRecoveryCodes.userId, subject.actorId),
          eq(userMfaRecoveryCodes.codeHash, hashRecoveryCode(code)),
          isNull(userMfaRecoveryCodes.usedAt),
        ),
      )
      .returning({ id: userMfaRecoveryCodes.id });
    if (spent.length === 0) {
      await recordPlatformAuditEvent(tx, {
        ...auditBase(subject, subject.actorId),
        action: "MFA_VERIFICATION_FAILED",
        metadata: { context: "login", method: "recovery_code" },
      });
      return null;
    }
    const remaining = await countUnusedRecoveryCodes(tx, subject.actorId);
    await recordPlatformAuditEvent(tx, {
      ...auditBase(subject, subject.actorId),
      action: "MFA_RECOVERY_CODE_USED",
      metadata: { recoveryCodesRemaining: remaining },
    });
    return remaining;
  });
}

async function countUnusedRecoveryCodes(
  db: Pick<AppDatabase, "select">,
  userId: string,
): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(userMfaRecoveryCodes)
    .where(and(eq(userMfaRecoveryCodes.userId, userId), isNull(userMfaRecoveryCodes.usedAt)));
  return row?.total ?? 0;
}

export interface MfaStatus {
  readonly enabled: boolean;
  readonly required: boolean;
  readonly recoveryCodesRemaining: number;
}

export async function getMfaStatus(
  actor: AuthActor,
  deps: MfaDependencies = defaultMfaDependencies(),
): Promise<MfaStatus> {
  const state = await loadMfaState(deps.db, actor.userId);
  const enabled = state?.mfaEnabled === true;
  return {
    enabled,
    required: isMfaRequired({ mfaRequired: state?.mfaRequired === true }, actor.roles),
    recoveryCodesRemaining: enabled ? await countUnusedRecoveryCodes(deps.db, actor.userId) : 0,
  };
}

export interface MfaEnrollment {
  /** Base32 secret for manual entry in the authenticator app. */
  readonly secret: string;
  readonly otpauthUri: string;
  readonly qrCodeDataUrl: string;
}

/**
 * Generates a new pending secret (replacing any earlier pending one). The factor
 * only becomes active once `confirmMfaEnrollment` receives a valid code.
 */
export async function startMfaEnrollment(
  actor: AuthActor,
  deps: MfaDependencies = defaultMfaDependencies(),
): Promise<MfaEnrollment> {
  const secret = generateTotpSecret();
  const pending = await deps.db
    .update(users)
    .set({ mfaSecretEnc: encryptMfaSecret(secret), mfaLastUsedStep: null, updatedAt: deps.clock() })
    .where(and(eq(users.id, actor.userId), eq(users.mfaEnabled, false)))
    .returning({ email: users.email });
  const account = pending[0];
  if (account === undefined) {
    throw new MfaError("MFA_ALREADY_ENABLED");
  }

  const otpauthUri = buildOtpauthUri({
    secret,
    issuer: getPlatformName(),
    accountName: account.email,
  });
  return {
    secret: encodeBase32(secret),
    otpauthUri,
    qrCodeDataUrl: await toDataURL(otpauthUri, {
      errorCorrectionLevel: "M",
      margin: 1,
      width: 240,
    }),
  };
}

/**
 * Activates the pending factor after the user proves the app is set up, issues fresh
 * recovery codes (returned once, stored hashed) and signs out the user's other sessions.
 */
export async function confirmMfaEnrollment(
  actor: AuthActor,
  input: MfaCodeInput,
  context: { readonly currentSessionToken: string; readonly clientMeta: RequestClientMetadata },
  deps: MfaDependencies = defaultMfaDependencies(),
): Promise<{ readonly recoveryCodes: readonly string[] }> {
  const { code } = mfaCodeSchema.parse(input);
  const subject: AuditSubject = {
    actorId: actor.userId,
    actorRole: actorRoleOf(actor),
    clientMeta: context.clientMeta,
  };

  const state = await loadMfaState(deps.db, actor.userId);
  if (state?.mfaEnabled === true) {
    throw new MfaError("MFA_ALREADY_ENABLED");
  }
  if (state?.mfaSecretEnc === null || state === undefined) {
    throw new MfaError("MFA_ENROLLMENT_NOT_STARTED");
  }

  await consumeAttempt(subject, "enrollment", deps);
  if (!(await acceptTotpCode(actor.userId, state.mfaSecretEnc, code, deps))) {
    await recordPlatformAuditEvent(deps.db, {
      ...auditBase(subject, actor.userId),
      action: "MFA_VERIFICATION_FAILED",
      metadata: { context: "enrollment", method: "totp" },
    });
    throw new MfaError("MFA_CODE_INVALID");
  }

  const recoveryCodes = generateRecoveryCodes();
  await platformTransaction(deps.db, async (tx) => {
    const now = deps.clock();
    await tx
      .update(users)
      .set({ mfaEnabled: true, updatedAt: now })
      .where(eq(users.id, actor.userId));
    await tx.delete(userMfaRecoveryCodes).where(eq(userMfaRecoveryCodes.userId, actor.userId));
    await tx.insert(userMfaRecoveryCodes).values(
      recoveryCodes.map((recoveryCode) => ({
        userId: actor.userId,
        codeHash: hashRecoveryCode(recoveryCode),
      })),
    );
    const revoked = await tx
      .update(sessions)
      .set({ revokedAt: now })
      .where(
        and(
          eq(sessions.userId, actor.userId),
          ne(sessions.tokenHash, hashSessionToken(context.currentSessionToken)),
          isNull(sessions.revokedAt),
        ),
      )
      .returning({ id: sessions.id });
    await recordPlatformAuditEvent(tx, {
      ...auditBase(subject, actor.userId),
      action: "MFA_ENROLLED",
      metadata: { recoveryCodesIssued: recoveryCodes.length, revokedSessionsCount: revoked.length },
    });
  });

  return { recoveryCodes };
}

type MfaResetOutcome =
  | { readonly kind: "NOT_MEMBER" }
  | { readonly kind: "SHARED" }
  | { readonly kind: "RESET"; readonly revokedSessionsCount: number };

/**
 * Clears the factor in the clinic's own transaction, where it is audited. The target must be a
 * member of the ADMIN's clinic and of no other one: the factor is global, so one clinic's ADMIN
 * clearing it would weaken the account in every clinic (spec 02, ticket 17). The account's row is
 * locked first: joining another clinic updates that row (new credentials), so an invitation
 * accepted meanwhile either commits before the check, which then sees the account shared, or
 * waits for this reset. A shared account's factor is reset by the operator (`clinic-admin reset-mfa`).
 * The ADMIN proves their TOTP (`proveAdmin`) only once the target is known to be resettable, so a
 * wrong target spends none of their attempts.
 */
async function resetInClinic(
  tx: TenantTx,
  subject: AuditSubject,
  targetUserId: string,
  proveAdmin: () => Promise<void>,
  now: Date,
): Promise<MfaResetOutcome> {
  const [target] = await tx
    .select({ id: users.id })
    .from(users)
    .where(eq(users.id, targetUserId))
    .for("update");
  if (target === undefined || (await clinicRolesOf(tx, targetUserId)).length === 0) {
    return { kind: "NOT_MEMBER" };
  }
  if (await belongsToOtherClinic(tx, targetUserId)) {
    await recordAuditEvent(tx, {
      ...auditBase(subject, targetUserId),
      action: "ACCESS_DENIED",
      metadata: { reason: "MFA reset of an account shared with another clinic" },
    });
    return { kind: "SHARED" };
  }
  await proveAdmin();
  await tx
    .update(users)
    .set({ mfaEnabled: false, mfaSecretEnc: null, mfaLastUsedStep: null, updatedAt: now })
    .where(eq(users.id, targetUserId));
  await tx.delete(userMfaRecoveryCodes).where(eq(userMfaRecoveryCodes.userId, targetUserId));
  const revoked = await tx
    .update(sessions)
    .set({ revokedAt: now })
    .where(and(eq(sessions.userId, targetUserId), isNull(sessions.revokedAt)))
    .returning({ id: sessions.id });
  await recordAuditEvent(tx, {
    ...auditBase(subject, targetUserId),
    action: "MFA_RESET",
    metadata: { revokedSessionsCount: revoked.length },
  });
  return { kind: "RESET", revokedSessionsCount: revoked.length };
}

/**
 * Lets an ADMIN clear the second factor (lost phone) of another member of their clinic who
 * belongs to no other clinic, after proving their own TOTP. The target's sessions end and, for
 * roles that require MFA, the next login forces a new enrollment. A temporary password alone
 * never clears the factor. The reset and its refusals are audited in the clinic.
 */
export async function resetUserMfa(
  scope: TenantScope,
  actor: AuthActor,
  targetUserId: string,
  input: MfaCodeInput,
  clientMeta: RequestClientMetadata,
  deps: MfaDependencies = defaultMfaDependencies(),
): Promise<{ readonly revokedSessionsCount: number }> {
  const subject: AuditSubject = { actorId: actor.userId, actorRole: "ADMIN", clientMeta };
  if (!hasRole(actor, "ADMIN")) {
    await scope.run((tx) =>
      recordAuditEvent(tx, {
        ...auditBase({ ...subject, actorRole: actorRoleOf(actor) }, targetUserId),
        action: "ACCESS_DENIED",
        metadata: { reason: "Denied MFA reset" },
      }),
    );
    throw new AuthorizationError({
      actorId: actor.userId,
      resource: "clinic_config",
      action: "update",
    });
  }

  const { code } = mfaCodeSchema.parse(input);
  if (targetUserId === actor.userId) {
    throw new MfaError("MFA_RESET_SELF");
  }
  if (!z.string().uuid().safeParse(targetUserId).success) {
    throw new MfaError("MFA_USER_NOT_FOUND");
  }
  const proveAdmin = () => assertValidTotp(subject, code, "admin_reset", deps);
  const outcome = await scope.run((tx) =>
    resetInClinic(tx, subject, targetUserId, proveAdmin, deps.clock()),
  );
  switch (outcome.kind) {
    case "NOT_MEMBER":
      throw new MfaError("MFA_USER_NOT_FOUND");
    case "SHARED":
      throw new MfaError("MFA_RESET_SHARED_ACCOUNT");
    case "RESET":
      return { revokedSessionsCount: outcome.revokedSessionsCount };
  }
}
