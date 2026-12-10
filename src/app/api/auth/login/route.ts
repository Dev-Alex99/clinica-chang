import { eq, or, sql } from "drizzle-orm";
import { cookies } from "next/headers";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { professionals, userRoles, users } from "@/db/schema";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { hashPassword, verifyPassword } from "@/lib/auth/password";
import {
  SESSION_COOKIE_NAME,
  createSession,
  extractRequestClientMetadata,
  getSessionActor,
  getSessionCookieOptions,
  revokeSession,
} from "@/lib/auth/session";
import { logger } from "@/lib/logger";
import { getRateLimitStore, rateLimitKey } from "@/lib/rate-limit/rate-limit-store";

const DEFAULT_USERNAME_DOMAIN = "clinicachang.cloud";
const LOGIN_IP_ROUTE = "POST /api/auth/login";
const LOGIN_ACCOUNT_ROUTE = "POST /api/auth/login#account";
const LOGIN_RATE_LIMIT_MAX_REQUESTS = 12;
const LOGIN_RATE_LIMIT_WINDOW_MS = 5 * 60_000;

const loginBodySchema = z
  .object({
    identifier: z.string().trim().min(1).max(255).optional(),
    email: z.string().trim().min(1).max(255).optional(),
    unlockCurrentSession: z.boolean().optional(),
    password: z.string().min(1, "Senha obrigatória."),
  })
  .refine(
    (value) =>
      (value.identifier !== undefined && value.identifier.length > 0) ||
      (value.email !== undefined && value.email.length > 0) ||
      value.unlockCurrentSession === true,
    { message: "Informe um usuário ou e-mail válido." },
  );

const ACCOUNT_RATE_LIMIT_MAX_REQUESTS = 10;
const ACCOUNT_RATE_LIMIT_WINDOW_MS = 15 * 60_000;

// Verified when no account matches, so response time does not reveal which users exist.
let decoyHash: Promise<string> | null = null;
function getDecoyHash(): Promise<string> {
  decoyHash ??= hashPassword("decoy-password-never-matches");
  return decoyHash;
}

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
} as const;

export async function POST(request: NextRequest) {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Corpo da requisição inválido." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const parsed = loginBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Informe um usuário ou e-mail e uma senha válidos." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const db = getDb();
  const normalizedIdentifier = (parsed.data.identifier ?? parsed.data.email ?? "")
    .trim()
    .toLowerCase();
  const { ipAddress, userAgent } = extractRequestClientMetadata(request.headers);
  const clientIp = ipAddress ?? "unknown";

  try {
    const rateLimitStore = getRateLimitStore();
    const rateLimit = await rateLimitStore.consume(rateLimitKey(LOGIN_IP_ROUTE, clientIp), {
      maxRequests: LOGIN_RATE_LIMIT_MAX_REQUESTS,
      windowMs: LOGIN_RATE_LIMIT_WINDOW_MS,
    });

    const accountLimit =
      rateLimit.allowed && normalizedIdentifier.length > 0
        ? await rateLimitStore.consume(rateLimitKey(LOGIN_ACCOUNT_ROUTE, normalizedIdentifier), {
            maxRequests: ACCOUNT_RATE_LIMIT_MAX_REQUESTS,
            windowMs: ACCOUNT_RATE_LIMIT_WINDOW_MS,
          })
        : null;
    const blocked = !rateLimit.allowed ? rateLimit : accountLimit?.allowed === false ? accountLimit : null;

    if (blocked !== null) {
      await recordAuditEvent(db, {
        actorId: null,
        action: "LOGIN_RATE_LIMITED",
        resourceType: "auth",
        ipAddress,
        userAgent,
        metadata: {
          retryAfterSeconds: blocked.retryAfterSeconds,
        },
      });

      return NextResponse.json(
        {
          error:
            "Muitas tentativas de acesso. Aguarde alguns minutos e tente novamente.",
        },
        {
          status: 429,
          headers: {
            ...NO_STORE_HEADERS,
            "Retry-After": String(blocked.retryAfterSeconds),
          },
        },
      );
    }

    let userRow:
      | {
          id: string;
          email: string;
          fullName: string;
          passwordHash: string;
          isActive: boolean;
          mustChangePassword: boolean;
        }
      | undefined;

    if (normalizedIdentifier.length === 0 && parsed.data.unlockCurrentSession === true) {
      const currentToken = (await cookies()).get(SESSION_COOKIE_NAME)?.value ?? "";
      const currentActor = await getSessionActor(currentToken, {
        includeLocked: true,
        includePendingPasswordChange: true,
      });
      if (currentActor === null) {
        return NextResponse.json(
          {
            error: "Sessão expirada. Clique em \"Sair da Conta\" para entrar novamente.",
            code: "SESSION_EXPIRED",
          },
          { status: 401, headers: NO_STORE_HEADERS },
        );
      }

      const [sessionUser] = await db
        .select({
          id: users.id,
          email: users.email,
          fullName: users.fullName,
          passwordHash: users.passwordHash,
          isActive: users.isActive,
          mustChangePassword: users.mustChangePassword,
        })
        .from(users)
        .where(eq(users.id, currentActor.userId))
        .limit(1);

      userRow = sessionUser;
    } else if (normalizedIdentifier.includes("@")) {
      const [exactMatch] = await db
        .select({
          id: users.id,
          email: users.email,
          fullName: users.fullName,
          passwordHash: users.passwordHash,
          isActive: users.isActive,
          mustChangePassword: users.mustChangePassword,
        })
        .from(users)
        .where(sql`lower(${users.email}) = ${normalizedIdentifier}`)
        .limit(1);

      userRow = exactMatch;
    } else {
      const defaultDomainEmail = `${normalizedIdentifier}@${DEFAULT_USERNAME_DOMAIN}`;
      const candidates = await db
        .select({
          id: users.id,
          email: users.email,
          fullName: users.fullName,
          passwordHash: users.passwordHash,
          isActive: users.isActive,
          mustChangePassword: users.mustChangePassword,
        })
        .from(users)
        .where(
          or(
            sql`lower(${users.email}) = ${defaultDomainEmail}`,
            sql`split_part(lower(${users.email}), '@', 1) = ${normalizedIdentifier}`,
          ),
        );

      const activeCandidates = candidates.filter((candidate) => candidate.isActive);
      if (activeCandidates.length === 1) {
        userRow = activeCandidates[0];
      } else if (activeCandidates.length > 1) {
        userRow = activeCandidates.find(
          (candidate) => candidate.email.toLowerCase() === defaultDomainEmail,
        );
      } else if (candidates.length === 1) {
        userRow = candidates[0];
      }
    }

    const canAuthenticate = userRow !== undefined && userRow.isActive;
    const verified = await verifyPassword(
      parsed.data.password,
      userRow !== undefined && userRow.isActive ? userRow.passwordHash : await getDecoyHash(),
    );
    const passwordMatches = canAuthenticate && verified;

    if (userRow === undefined || !userRow.isActive || !passwordMatches) {
      await recordAuditEvent(db, {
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

      return NextResponse.json(
        { error: "Credenciais inválidas." },
        { status: 401, headers: NO_STORE_HEADERS },
      );
    }

    const [roleRows, professionalRows] = await Promise.all([
      db
        .select({ role: userRoles.role })
        .from(userRoles)
        .where(eq(userRoles.userId, userRow.id)),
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

      return NextResponse.json(
        { error: "Usuário sem perfis de acesso configurados." },
        { status: 403, headers: NO_STORE_HEADERS },
      );
    }

    const previousToken = (await cookies()).get(SESSION_COOKIE_NAME)?.value ?? "";

    const createdSession = await db.transaction(async (tx) => {
      // Rotate: the session being replaced (including a locked one) must not stay usable.
      await revokeSession(previousToken, tx);
      const session = await createSession(userRow.id, ipAddress, userAgent, tx);

      await tx
        .update(users)
        .set({ lastLoginAt: new Date(), updatedAt: new Date() })
        .where(eq(users.id, userRow.id));

      await recordAuditEvent(tx, {
        actorId: userRow.id,
        actorRole: roles[0] ?? null,
        action: "LOGIN_SUCCESS",
        resourceType: "session",
        resourceId: session.sessionId,
        ipAddress,
        userAgent,
        metadata: { roles },
      });

      return session;
    });

    const professional = professionalRows[0];
    const safeActor = {
      userId: userRow.id,
      email: userRow.email,
      fullName: userRow.fullName,
      roles,
      isActive: userRow.isActive,
      professionalId: professional?.id ?? null,
      councilType: professional?.councilType ?? null,
      councilNumber: professional?.councilNumber ?? null,
      ...(professional !== undefined ? { councilActive: professional.isActive } : {}),
    };

    const response = NextResponse.json(
      { actor: safeActor, mustChangePassword: userRow.mustChangePassword },
      { status: 200, headers: NO_STORE_HEADERS },
    );

    response.cookies.set(
      SESSION_COOKIE_NAME,
      createdSession.token,
      getSessionCookieOptions(createdSession.expiresAt),
    );

    return response;
  } catch (error: unknown) {
    logger.error("Unexpected error during login", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });

    return NextResponse.json(
      { error: "Erro interno ao autenticar." },
      { status: 500, headers: NO_STORE_HEADERS },
    );
  }
}
