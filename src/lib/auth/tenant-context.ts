import { eq } from "drizzle-orm";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import type { PlatformDb } from "@/db";
import type { ClinicId } from "@/db/clinic-id";
import { clinics } from "@/db/schema";
import { createTenantScope } from "@/db/tenant-scope";
import type { TenantScope } from "@/db/tenant-scope";
import type { ClinicMembership } from "@/lib/auth/clinic-membership";
import type { AuthActor } from "@/lib/auth/roles";
import { loginPathFor, REQUESTED_PAGE_HEADER, termsAcceptancePathFor } from "@/lib/auth/next-path";
import { TERMS_ACCEPTANCE_REQUIRED_MESSAGE } from "@/lib/auth/platform-terms";
import { resolveSessionContext, SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { CLINIC_ID_HEADER } from "@/lib/client/clinic-context";
import type { ShellClinic } from "@/lib/client/clinic-context";

export type { ShellClinic } from "@/lib/client/clinic-context";

/** Who is acting, in which clinic, and the only database handle for that clinic's rows. */
export interface TenantContext {
  readonly actor: AuthActor;
  readonly clinicId: ClinicId;
  readonly scope: TenantScope;
  readonly shellClinic: ShellClinic;
  /** The account holder's name, for the app header's account menu. */
  readonly accountName: string;
}

export type TenantContextResolution =
  | { readonly kind: "ACTIVE"; readonly context: TenantContext }
  | { readonly kind: "UNAUTHENTICATED" }
  /** The account must accept the current Platform Terms of Use before accessing clinic data. */
  | { readonly kind: "TERMS_ACCEPTANCE_REQUIRED" }
  /** The session has no usable clinic: none chosen yet, suspended, or the membership was removed. */
  | { readonly kind: "NO_CLINIC" }
  /** The active clinic demands a second factor the account has not enrolled yet. */
  | { readonly kind: "MFA_ENROLLMENT_REQUIRED" }
  /** A mutation sent from a tab that was opened in another clinic (stale `X-Clinic-Id`). */
  | { readonly kind: "CLINIC_CONTEXT_CHANGED" };

export interface TenantRequest {
  readonly token: string;
  /** `true` for every method other than GET, HEAD and OPTIONS. */
  readonly isMutation: boolean;
  /** `X-Clinic-Id` sent by `apiFetch`: the clinic the tab was rendered in. */
  readonly clinicIdHeader: string | null;
}

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function shellClinicOf(
  clinic: ClinicMembership,
  memberships: readonly ClinicMembership[],
  voiceDictationEnabled: boolean,
): ShellClinic {
  return {
    clinicId: clinic.clinicId,
    displayName: clinic.displayName,
    canSwitchClinic: memberships.length > 1,
    voiceDictationEnabled,
  };
}

/**
 * Resolves the tenant context of a request (spec 02, D3): the session's active clinic, the
 * roles and professional profile held there, and its TenantScope. A mutation must carry the
 * active clinic in `X-Clinic-Id`; a missing or different value means the tab belongs to
 * another clinic, so nothing may be written.
 */
export async function resolveTenantContext(
  request: TenantRequest,
  db?: PlatformDb,
  requiredTermsVersion?: string,
): Promise<TenantContextResolution> {
  const session = await resolveSessionContext(request.token, {
    ...(db === undefined ? {} : { db }),
    ...(requiredTermsVersion === undefined ? {} : { requiredTermsVersion }),
  });
  switch (session.kind) {
    case "UNAUTHENTICATED":
    case "TERMS_ACCEPTANCE_REQUIRED":
    case "NO_CLINIC":
    case "MFA_ENROLLMENT_REQUIRED":
      return { kind: session.kind };
    case "ACTIVE":
      break;
  }

  const { clinicId } = session.clinic;
  if (request.isMutation && request.clinicIdHeader?.toLowerCase() !== clinicId) {
    return { kind: "CLINIC_CONTEXT_CHANGED" };
  }
  const scope = createTenantScope(clinicId, db);
  const [clinicRow] = await scope.run((tx) =>
    tx
      .select({ voiceDictationEnabled: clinics.voiceDictationEnabled })
      .from(clinics)
      .where(eq(clinics.id, clinicId))
      .limit(1),
  );
  return {
    kind: "ACTIVE",
    context: {
      actor: session.actor,
      clinicId,
      scope,
      shellClinic: shellClinicOf(
        session.clinic,
        session.clinics,
        clinicRow?.voiceDictationEnabled ?? false,
      ),
      accountName: session.identity.fullName,
    },
  };
}

const NO_STORE_HEADERS = { "Cache-Control": "no-store" } as const;

function errorResponse(status: 401 | 403 | 409, code: string, message: string): NextResponse {
  return NextResponse.json({ error: { code, message } }, { status, headers: NO_STORE_HEADERS });
}

/** Error envelope of a request that has no tenant context; `apiFetch` reacts to these codes. */
function rejectionResponse(kind: Exclude<TenantContextResolution["kind"], "ACTIVE">): NextResponse {
  switch (kind) {
    case "UNAUTHENTICATED":
    case "MFA_ENROLLMENT_REQUIRED":
      return errorResponse(401, "UNAUTHORIZED", "Autenticação necessária.");
    case "TERMS_ACCEPTANCE_REQUIRED":
      return errorResponse(403, "TERMS_ACCEPTANCE_REQUIRED", TERMS_ACCEPTANCE_REQUIRED_MESSAGE);
    case "NO_CLINIC":
      return errorResponse(
        409,
        "CLINIC_SELECTION_REQUIRED",
        "Nenhuma clínica ativa nesta sessão. Selecione a clínica para continuar.",
      );
    case "CLINIC_CONTEXT_CHANGED":
      return errorResponse(
        409,
        "CLINIC_CONTEXT_CHANGED",
        "A clínica ativa foi alterada em outra aba. Recarregue a página para continuar.",
      );
  }
}

export type TenantContextResult =
  ({ readonly ok: true } & TenantContext) | { readonly ok: false; readonly response: NextResponse };

/**
 * The only way an API route obtains `{ actor, clinicId, scope }`. On failure it hands back the
 * response to return as is: 401 without a session, 409 without an active clinic or when a
 * mutation comes from a tab of another clinic. Nothing has run yet, so nothing was written.
 */
export async function requireTenantContext(
  request: NextRequest,
  db?: PlatformDb,
  requiredTermsVersion?: string,
): Promise<TenantContextResult> {
  const resolution = await resolveTenantContext(
    {
      token: request.cookies.get(SESSION_COOKIE_NAME)?.value ?? "",
      isMutation: !SAFE_METHODS.has(request.method.toUpperCase()),
      clinicIdHeader: request.headers.get(CLINIC_ID_HEADER),
    },
    db,
    requiredTermsVersion,
  );
  return resolution.kind === "ACTIVE"
    ? { ok: true, ...resolution.context }
    : { ok: false, response: rejectionResponse(resolution.kind) };
}

/**
 * Tenant context of a read-only request that may also come from a paired TV (painel, SSE):
 * `null` when there is no staff session with an active clinic.
 */
export async function findTenantContext(request: NextRequest): Promise<TenantContext | null> {
  const resolution = await resolveTenantContext({
    token: request.cookies.get(SESSION_COOKIE_NAME)?.value ?? "",
    isMutation: false,
    clinicIdHeader: null,
  });
  return resolution.kind === "ACTIVE" ? resolution.context : null;
}

async function currentSessionToken(): Promise<string> {
  return (await cookies()).get(SESSION_COOKIE_NAME)?.value ?? "";
}

/**
 * The only way a page obtains `{ actor, clinicId, scope }`. Redirects to the login without a
 * session (with `?next=` this page), to the clinic picker without an active clinic, and to the MFA enrollment when the
 * active clinic demands a second factor first.
 */
export async function requireTenantPageContext(): Promise<TenantContext> {
  const resolution = await resolveTenantContext({
    token: await currentSessionToken(),
    isMutation: false,
    clinicIdHeader: null,
  });
  switch (resolution.kind) {
    case "ACTIVE":
      return resolution.context;
    case "UNAUTHENTICATED":
    case "CLINIC_CONTEXT_CHANGED":
      // Back to this page after signing in again (F17): the middleware names it.
      redirect(loginPathFor((await headers()).get(REQUESTED_PAGE_HEADER)));
    case "TERMS_ACCEPTANCE_REQUIRED":
      redirect(termsAcceptancePathFor((await headers()).get(REQUESTED_PAGE_HEADER)));
    case "NO_CLINIC":
      redirect("/selecionar-clinica");
    case "MFA_ENROLLMENT_REQUIRED":
      redirect("/configurar-mfa");
  }
}

/** Like {@link requireTenantPageContext}, for pages that also serve a paired TV (`/painel`). */
export async function findTenantPageContext(): Promise<TenantContext | null> {
  const resolution = await resolveTenantContext({
    token: await currentSessionToken(),
    isMutation: false,
    clinicIdHeader: null,
  });
  return resolution.kind === "ACTIVE" ? resolution.context : null;
}
