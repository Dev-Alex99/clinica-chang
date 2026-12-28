import { z } from "zod";
import { platformTransaction } from "@/db";
import type { PlatformDb } from "@/db";
import { userTermsAcceptances } from "@/db/schema";
import { recordPlatformAuditEvent } from "@/lib/audit/audit-service";
import { homePathFor } from "@/lib/auth/home-path";
import { isMfaRequired } from "@/lib/auth/mfa/mfa-policy";
import { defaultMfaDependencies } from "@/lib/auth/mfa/mfa-service";
import { safeNextPath } from "@/lib/auth/next-path";
import { hasAcceptedPlatformTerms } from "@/lib/auth/platform-terms";
import { findSessionIdentity, resolveSessionContext } from "@/lib/auth/session";
import type {
  RequestClientMetadata,
  SessionContextWithPendingMfaAndTerms,
} from "@/lib/auth/session";
import { CURRENT_PLATFORM_TERMS_VERSION } from "@/lib/privacy/platform-terms-content";

export const termsAcceptanceBodySchema = z.object({
  version: z.literal(CURRENT_PLATFORM_TERMS_VERSION, {
    errorMap: () => ({
      message:
        "A versão dos Termos de Uso está desatualizada. Recarregue a página e tente novamente.",
    }),
  }),
  accepted: z.literal(true, {
    errorMap: () => ({
      message: "Marque a opção de concordância com os Termos de Uso para continuar.",
    }),
  }),
  nextPath: z.string().nullable().optional(),
});

export interface AcceptPlatformTermsInput {
  readonly version: string;
  readonly accepted: true;
  readonly nextPath?: string | null;
}

export interface TermsAcceptanceOptions {
  readonly db?: PlatformDb;
  /** Defaults to {@link CURRENT_PLATFORM_TERMS_VERSION}; tests may pass a bumped version. */
  readonly requiredVersion?: string;
}

export type TermsAcceptanceOutcome =
  | { readonly kind: "UNAUTHENTICATED" }
  /** Password change always comes before accepting the Terms of Use. */
  | { readonly kind: "PASSWORD_CHANGE_REQUIRED" }
  | { readonly kind: "VERSION_MISMATCH" }
  | {
      readonly kind: "ACCEPTED";
      readonly termsVersion: string;
      readonly alreadyAccepted: boolean;
      readonly mustChangePassword: false;
      readonly needsClinicSelection: boolean;
      readonly mfaSetupRequired: boolean;
      readonly nextPath: string;
    };

export type TermsGateState =
  | { readonly kind: "UNAUTHENTICATED" }
  | { readonly kind: "PASSWORD_CHANGE_REQUIRED" }
  | { readonly kind: "ALREADY_ACCEPTED"; readonly nextPath: string }
  | { readonly kind: "PENDING"; readonly userId: string };

function nextDestinationAfterTerms(
  session: Exclude<SessionContextWithPendingMfaAndTerms, { readonly kind: "UNAUTHENTICATED" }>,
  requestedNext: string | null | undefined,
): {
  readonly needsClinicSelection: boolean;
  readonly mfaSetupRequired: boolean;
  readonly nextPath: string;
} {
  if (session.kind === "NO_CLINIC") {
    const mfaSetupRequired =
      session.identity.mfaRequired && !session.identity.mfaEnabled && session.clinics.length > 0;
    return {
      needsClinicSelection: true,
      mfaSetupRequired,
      nextPath: "/selecionar-clinica",
    };
  }
  const mfaSetupRequired =
    !session.identity.mfaEnabled && isMfaRequired(session.identity, session.actor.roles);
  const safeNext = safeNextPath(requestedNext);
  return {
    needsClinicSelection: false,
    mfaSetupRequired,
    nextPath: mfaSetupRequired ? "/configurar-mfa" : (safeNext ?? homePathFor(session.actor.roles)),
  };
}

/**
 * Resolves what `/aceitar-termos` should render or redirect to for `token`, enforcing the exact
 * gate order: `trocar-senha` -> `aceitar-termos` -> `selecionar-clinica` -> `configurar-mfa`.
 */
export async function getTermsAcceptanceGateState(
  token: string,
  requestedNext: string | null = null,
  options: TermsAcceptanceOptions = {},
): Promise<TermsGateState> {
  const db = options.db ?? defaultMfaDependencies().db;
  const requiredVersion = options.requiredVersion ?? CURRENT_PLATFORM_TERMS_VERSION;
  const session = await resolveSessionContext(token, {
    db,
    includePendingPasswordChange: true,
    includePendingTermsAcceptance: true,
    includePendingMfaEnrollment: true,
  });
  if (session.kind === "UNAUTHENTICATED") {
    return { kind: "UNAUTHENTICATED" };
  }
  if ((await findSessionIdentity(token, { db })) === null) {
    return { kind: "PASSWORD_CHANGE_REQUIRED" };
  }
  if (await hasAcceptedPlatformTerms(db, session.identity.userId, requiredVersion)) {
    const { nextPath } = nextDestinationAfterTerms(session, requestedNext);
    return { kind: "ALREADY_ACCEPTED", nextPath };
  }
  return { kind: "PENDING", userId: session.identity.userId };
}

/**
 * Records the signed-in account's acceptance of the current Platform Terms of Use atomically with
 * a platform audit event (`USER_TERMS_ACCEPTED`, zero PII — userId and termsVersion only).
 * Idempotent on duplicate `(user_id, terms_version)`.
 */
export async function acceptPlatformTerms(
  token: string,
  input: AcceptPlatformTermsInput,
  clientMeta: RequestClientMetadata,
  options: TermsAcceptanceOptions = {},
): Promise<TermsAcceptanceOutcome> {
  const db = options.db ?? defaultMfaDependencies().db;
  const requiredVersion = options.requiredVersion ?? CURRENT_PLATFORM_TERMS_VERSION;
  if (input.version !== requiredVersion) {
    return { kind: "VERSION_MISMATCH" };
  }

  const session = await resolveSessionContext(token, {
    db,
    includePendingPasswordChange: true,
    includePendingTermsAcceptance: true,
    includePendingMfaEnrollment: true,
  });
  if (session.kind === "UNAUTHENTICATED") {
    return { kind: "UNAUTHENTICATED" };
  }
  if ((await findSessionIdentity(token, { db })) === null) {
    return { kind: "PASSWORD_CHANGE_REQUIRED" };
  }

  const inserted = await platformTransaction(db, async (tx) => {
    const rows = await tx
      .insert(userTermsAcceptances)
      .values({
        userId: session.identity.userId,
        termsVersion: requiredVersion,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
      })
      .onConflictDoNothing({
        target: [userTermsAcceptances.userId, userTermsAcceptances.termsVersion],
      })
      .returning({ id: userTermsAcceptances.id });

    const created = rows[0];
    if (created !== undefined) {
      await recordPlatformAuditEvent(tx, {
        actorId: session.identity.userId,
        actorRole: session.kind === "ACTIVE" ? (session.actor.roles[0] ?? null) : null,
        action: "USER_TERMS_ACCEPTED",
        resourceType: "platform_terms",
        resourceId: created.id,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: {
          userId: session.identity.userId,
          termsVersion: requiredVersion,
        },
      });
    }
    return created !== undefined;
  });

  const destination = nextDestinationAfterTerms(session, input.nextPath);
  return {
    kind: "ACCEPTED",
    termsVersion: requiredVersion,
    alreadyAccepted: !inserted,
    mustChangePassword: false,
    ...destination,
  };
}

/** Whether `userId` has accepted the current Platform Terms (default platform DB handle). */
export async function hasUserAcceptedCurrentTerms(
  userId: string,
  options: TermsAcceptanceOptions = {},
): Promise<boolean> {
  const db = options.db ?? defaultMfaDependencies().db;
  const requiredVersion = options.requiredVersion ?? CURRENT_PLATFORM_TERMS_VERSION;
  return hasAcceptedPlatformTerms(db, userId, requiredVersion);
}
