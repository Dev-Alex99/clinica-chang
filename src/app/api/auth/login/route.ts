import { eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getDb } from "@/db";
import { professionals, userRoles, users } from "@/db/schema";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { verifyPassword } from "@/lib/auth/password";
import {
  SESSION_COOKIE_NAME,
  createSession,
  extractRequestClientMetadata,
  getSessionCookieOptions,
} from "@/lib/auth/session";
import { logger } from "@/lib/logger";

const loginBodySchema = z.object({
  email: z.string().trim().email("E-mail inválido."),
  password: z.string().min(1, "Senha obrigatória."),
});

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
      { error: "Informe um e-mail e uma senha válidos." },
      { status: 400, headers: NO_STORE_HEADERS },
    );
  }

  const db = getDb();
  const normalizedEmail = parsed.data.email.toLowerCase();
  const { ipAddress, userAgent } = extractRequestClientMetadata(request.headers);

  try {
    const [userRow] = await db
      .select({
        id: users.id,
        email: users.email,
        fullName: users.fullName,
        passwordHash: users.passwordHash,
        isActive: users.isActive,
      })
      .from(users)
      .where(eq(users.email, normalizedEmail))
      .limit(1);

    const passwordMatches =
      userRow !== undefined && userRow.isActive
        ? await verifyPassword(parsed.data.password, userRow.passwordHash)
        : false;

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

    const createdSession = await db.transaction(async (tx) => {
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
      { actor: safeActor },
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
