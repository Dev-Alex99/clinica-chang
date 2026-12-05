import { createHash, randomBytes, randomInt } from "node:crypto";
import { desc, eq } from "drizzle-orm";
import { cookies } from "next/headers";
import { z } from "zod";
import { getDb } from "@/db";
import type { AppDatabase } from "@/db";
import { tvDisplayDevices } from "@/db/schema";
import type { TvDeviceStatus } from "@/db/schema/enums";
import { generateUuidV7 } from "@/db/uuid";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { AuthorizationError } from "@/lib/auth/rbac";
import { hasAnyRole } from "@/lib/auth/roles";
import type { AuthActor, Role } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";

export const TV_DEVICE_COOKIE_NAME = "cc_tv_device";
export const TV_DEVICE_COOKIE_MAX_AGE_SECONDS = 31_536_000; // 365 days
/** A paired TV that has not polled for this long must be paired again. */
export const TV_DEVICE_IDLE_EXPIRY_MS = 60 * 24 * 60 * 60 * 1000; // 60 days
export const TV_PAIRING_TTL_MS = 15 * 60 * 1000; // 15 minutes
export const DEFAULT_TV_DEVICE_LABEL = "TV Sala de Espera";

const TV_DEVICE_TOKEN_BYTES = 32;
const PAIRING_CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const PAIRING_CODE_LENGTH = 6;
const MAX_PAIRING_CODE_ATTEMPTS = 5;

const TV_ADMIN_ROLES: readonly Role[] = ["SECRETARY", "ADMIN"];

export const TV_PAIRING_INVALID_MESSAGE_PT_BR =
  "Código inválido ou expirado. Gere um novo código na TV.";

export const pairTvDeviceInputSchema = z.object({
  code: z.string().trim().min(1, "Informe o código exibido na TV.").max(24),
  label: z
    .string()
    .trim()
    .min(1, "Informe um nome válido para a TV.")
    .max(120, "O nome da TV deve ter no máximo 120 caracteres.")
    .optional(),
});

export type PairTvDeviceInput = z.infer<typeof pairTvDeviceInputSchema>;

const tvDeviceIdSchema = z.string().uuid("Identificador de dispositivo inválido.");

export class TvPairingCodeError extends Error {
  public readonly statusCode: 404 | 410;
  public readonly code: "TV_PAIRING_CODE_NOT_FOUND" | "TV_PAIRING_CODE_EXPIRED";
  public readonly userMessagePtBr: string;

  constructor(params: {
    statusCode: 404 | 410;
    code: "TV_PAIRING_CODE_NOT_FOUND" | "TV_PAIRING_CODE_EXPIRED";
    message?: string;
    userMessagePtBr?: string;
  }) {
    super(params.message ?? params.code);
    this.name = "TvPairingCodeError";
    this.statusCode = params.statusCode;
    this.code = params.code;
    this.userMessagePtBr = params.userMessagePtBr ?? TV_PAIRING_INVALID_MESSAGE_PT_BR;
  }
}

export class TvDeviceNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "TV_DEVICE_NOT_FOUND" as const;
  public readonly userMessagePtBr: string;

  constructor(message = "TV device not found") {
    super(message);
    this.name = "TvDeviceNotFoundError";
    this.userMessagePtBr = "Dispositivo de TV não encontrado.";
  }
}

export interface RequestedTvPairing {
  readonly id: string;
  readonly rawToken: string;
  readonly pairingCodeFormatted: string;
  readonly expiresAt: Date;
}

export interface TvDeviceLookup {
  readonly id: string;
  readonly status: TvDeviceStatus;
  readonly label: string;
  readonly pairingCodeFormatted: string | null;
  readonly pairingExpiresAt: Date;
}

export interface TvDeviceSummary {
  readonly id: string;
  readonly label: string;
  readonly status: TvDeviceStatus;
  readonly pairedByUserId: string | null;
  readonly pairedAt: Date | null;
  readonly lastSeenAt: Date | null;
  readonly revokedAt: Date | null;
  readonly createdAt: Date;
}

export function hashTvDeviceToken(rawToken: string): string {
  return createHash("sha256").update(rawToken).digest("hex");
}

export function formatPairingCode(normalizedCode: string): string {
  const clean = normalizePairingCode(normalizedCode);
  if (clean.length !== PAIRING_CODE_LENGTH) {
    return clean;
  }
  return `${clean.slice(0, 3)}-${clean.slice(3, 6)}`;
}

export function normalizePairingCode(rawCode: string): string {
  return rawCode.replace(/[\s-]+/g, "").toUpperCase();
}

function generatePairingCode(): string {
  let code = "";
  for (let i = 0; i < PAIRING_CODE_LENGTH; i += 1) {
    const idx = randomInt(0, PAIRING_CODE_ALPHABET.length);
    const char = PAIRING_CODE_ALPHABET[idx];
    if (char !== undefined) {
      code += char;
    }
  }
  return code;
}

function generateRawDeviceToken(): string {
  return randomBytes(TV_DEVICE_TOKEN_BYTES).toString("base64url");
}

function isUniqueViolationError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) {
    return false;
  }
  const pgError = error as { code?: unknown; cause?: { code?: unknown } };
  return pgError.code === "23505" || pgError.cause?.code === "23505";
}

function resolvePrimaryActorRole(actor: AuthActor): string {
  if (actor.roles.includes("SECRETARY")) {
    return "SECRETARY";
  }
  if (actor.roles.includes("ADMIN")) {
    return "ADMIN";
  }
  return actor.roles[0] ?? "UNKNOWN";
}

function assertCanManageTvDevices(
  actor: AuthActor,
  action: "read" | "update" | "delete",
): void {
  if (actor.isActive === false || !hasAnyRole(actor, TV_ADMIN_ROLES)) {
    throw new AuthorizationError({
      actorId: actor.userId,
      resource: "clinic_config",
      action,
      userMessagePtBr:
        "Apenas a recepção ou administração podem gerenciar TVs do painel.",
    });
  }
}

export function getTvDeviceCookieOptions(): {
  readonly httpOnly: true;
  readonly sameSite: "lax";
  readonly secure: boolean;
  readonly path: "/";
  readonly maxAge: number;
} {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: TV_DEVICE_COOKIE_MAX_AGE_SECONDS,
  };
}

/**
 * Creates a new PENDING TV pairing request with an unambiguous 6-char code
 * (displayed as `XXX-XXX`) and a 256-bit opaque device token stored only as SHA-256.
 */
export async function requestTvPairing(
  db: AppDatabase = getDb(),
  now: Date = new Date(),
): Promise<RequestedTvPairing> {
  const expiresAt = new Date(now.getTime() + TV_PAIRING_TTL_MS);

  for (let attempt = 0; attempt < MAX_PAIRING_CODE_ATTEMPTS; attempt += 1) {
    const id = generateUuidV7();
    const normalizedCode = generatePairingCode();
    const rawToken = generateRawDeviceToken();
    const deviceTokenHash = hashTvDeviceToken(rawToken);

    try {
      await db.insert(tvDisplayDevices).values({
        id,
        pairingCode: normalizedCode,
        deviceTokenHash,
        label: DEFAULT_TV_DEVICE_LABEL,
        status: "PENDING",
        pairingExpiresAt: expiresAt,
      });

      return {
        id,
        rawToken,
        pairingCodeFormatted: formatPairingCode(normalizedCode),
        expiresAt,
      };
    } catch (error: unknown) {
      if (isUniqueViolationError(error) && attempt < MAX_PAIRING_CODE_ATTEMPTS - 1) {
        continue;
      }
      throw error;
    }
  }

  throw new Error("Unable to generate unique TV pairing code after maximum attempts");
}

/**
 * Looks up a TV device by its opaque token (SHA-256 hashed).
 * Returns `null` if missing or if `PENDING` and `pairingExpiresAt < now`.
 */
export async function getTvDeviceByToken(
  rawToken: string,
  db: AppDatabase = getDb(),
  now: Date = new Date(),
): Promise<TvDeviceLookup | null> {
  if (rawToken.trim().length === 0) {
    return null;
  }

  const tokenHash = hashTvDeviceToken(rawToken);
  const [row] = await db
    .select({
      id: tvDisplayDevices.id,
      status: tvDisplayDevices.status,
      label: tvDisplayDevices.label,
      pairingCode: tvDisplayDevices.pairingCode,
      pairingExpiresAt: tvDisplayDevices.pairingExpiresAt,
      lastSeenAt: tvDisplayDevices.lastSeenAt,
    })
    .from(tvDisplayDevices)
    .where(eq(tvDisplayDevices.deviceTokenHash, tokenHash))
    .limit(1);

  if (row === undefined) {
    return null;
  }

  if (row.status === "PENDING" && row.pairingExpiresAt.getTime() < now.getTime()) {
    return null;
  }

  if (
    row.status === "PAIRED" &&
    row.lastSeenAt !== null &&
    now.getTime() - row.lastSeenAt.getTime() > TV_DEVICE_IDLE_EXPIRY_MS
  ) {
    return null;
  }

  return {
    id: row.id,
    status: row.status,
    label: row.label,
    pairingCodeFormatted:
      row.pairingCode !== null ? formatPairingCode(row.pairingCode) : null,
    pairingExpiresAt: row.pairingExpiresAt,
  };
}

/**
 * Reads the `cc_tv_device` HttpOnly cookie from the current Next.js request
 * and resolves the TV device record (or `null`).
 */
export async function getCurrentTvDevice(
  db: AppDatabase = getDb(),
  now: Date = new Date(),
): Promise<TvDeviceLookup | null> {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(TV_DEVICE_COOKIE_NAME)?.value;
  if (rawToken === undefined || rawToken.trim().length === 0) {
    return null;
  }

  return getTvDeviceByToken(rawToken, db, now);
}

/**
 * Updates `lastSeenAt` for a paired TV device.
 */
export async function touchTvDeviceLastSeen(
  id: string,
  db: AppDatabase = getDb(),
  now: Date = new Date(),
): Promise<void> {
  await db
    .update(tvDisplayDevices)
    .set({ lastSeenAt: now })
    .where(eq(tvDisplayDevices.id, id));
}

/**
 * Lists active `PAIRED` TV devices ordered by `pairedAt DESC`.
 * Restricted to `SECRETARY` and `ADMIN`. Never exposes `deviceTokenHash`.
 */
export async function listTvDevices(
  actor: AuthActor,
  db: AppDatabase = getDb(),
): Promise<TvDeviceSummary[]> {
  assertCanManageTvDevices(actor, "read");

  const rows = await db
    .select({
      id: tvDisplayDevices.id,
      label: tvDisplayDevices.label,
      status: tvDisplayDevices.status,
      pairedByUserId: tvDisplayDevices.pairedByUserId,
      pairedAt: tvDisplayDevices.pairedAt,
      lastSeenAt: tvDisplayDevices.lastSeenAt,
      revokedAt: tvDisplayDevices.revokedAt,
      createdAt: tvDisplayDevices.createdAt,
    })
    .from(tvDisplayDevices)
    .where(eq(tvDisplayDevices.status, "PAIRED"))
    .orderBy(desc(tvDisplayDevices.pairedAt), desc(tvDisplayDevices.createdAt));

  return rows;
}

/**
 * Pairs a `PENDING` TV device by its 6-character code (case/hyphen-insensitive).
 * Locks the row `FOR UPDATE`, rejects missing/expired/already-used codes with 404/410,
 * and records a fail-closed `TV_DEVICE_PAIRED` audit event in the same transaction.
 */
export async function pairTvDeviceByCode(
  actor: AuthActor,
  rawInput: unknown,
  clientMeta: RequestClientMetadata = { ipAddress: null, userAgent: null },
  db: AppDatabase = getDb(),
  now: Date = new Date(),
): Promise<TvDeviceSummary> {
  assertCanManageTvDevices(actor, "update");

  const parsed = pairTvDeviceInputSchema.parse(rawInput);
  const normalizedCode = normalizePairingCode(parsed.code);

  if (normalizedCode.length !== PAIRING_CODE_LENGTH) {
    throw new TvPairingCodeError({
      statusCode: 404,
      code: "TV_PAIRING_CODE_NOT_FOUND",
      message: "Normalized TV pairing code length is invalid",
    });
  }

  return db.transaction(async (tx) => {
    const [device] = await tx
      .select({
        id: tvDisplayDevices.id,
        label: tvDisplayDevices.label,
        status: tvDisplayDevices.status,
        pairingExpiresAt: tvDisplayDevices.pairingExpiresAt,
      })
      .from(tvDisplayDevices)
      .where(eq(tvDisplayDevices.pairingCode, normalizedCode))
      .for("update")
      .limit(1);

    if (device === undefined) {
      throw new TvPairingCodeError({
        statusCode: 404,
        code: "TV_PAIRING_CODE_NOT_FOUND",
        message: "TV pairing code not found",
      });
    }

    if (
      device.status !== "PENDING" ||
      device.pairingExpiresAt.getTime() < now.getTime()
    ) {
      throw new TvPairingCodeError({
        statusCode: 410,
        code: "TV_PAIRING_CODE_EXPIRED",
        message: "TV pairing code is expired or already used",
      });
    }

    const nextLabel =
      parsed.label !== undefined && parsed.label.length > 0
        ? parsed.label
        : device.label || DEFAULT_TV_DEVICE_LABEL;

    const [updated] = await tx
      .update(tvDisplayDevices)
      .set({
        status: "PAIRED",
        label: nextLabel,
        pairedByUserId: actor.userId,
        pairedAt: now,
        lastSeenAt: now,
      })
      .where(eq(tvDisplayDevices.id, device.id))
      .returning({
        id: tvDisplayDevices.id,
        label: tvDisplayDevices.label,
        status: tvDisplayDevices.status,
        pairedByUserId: tvDisplayDevices.pairedByUserId,
        pairedAt: tvDisplayDevices.pairedAt,
        lastSeenAt: tvDisplayDevices.lastSeenAt,
        revokedAt: tvDisplayDevices.revokedAt,
        createdAt: tvDisplayDevices.createdAt,
      });

    if (updated === undefined) {
      throw new Error("Failed to update TV device during pairing");
    }

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolvePrimaryActorRole(actor),
      action: "TV_DEVICE_PAIRED",
      resourceType: "tv_display_device",
      resourceId: updated.id,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: {
        label: updated.label,
      },
    });

    return updated;
  });
}

/**
 * Revokes a TV device by ID, immediately invalidating its access to `/api/v1/painel/calls`
 * and `/api/v1/encounters/stream`, and writes a fail-closed `TV_DEVICE_REVOKED` audit event.
 */
export async function revokeTvDevice(
  actor: AuthActor,
  id: string,
  clientMeta: RequestClientMetadata = { ipAddress: null, userAgent: null },
  db: AppDatabase = getDb(),
  now: Date = new Date(),
): Promise<TvDeviceSummary> {
  assertCanManageTvDevices(actor, "delete");

  const parsedId = tvDeviceIdSchema.parse(id);

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({
        id: tvDisplayDevices.id,
        label: tvDisplayDevices.label,
        status: tvDisplayDevices.status,
      })
      .from(tvDisplayDevices)
      .where(eq(tvDisplayDevices.id, parsedId))
      .for("update")
      .limit(1);

    if (existing === undefined) {
      throw new TvDeviceNotFoundError();
    }

    const [updated] = await tx
      .update(tvDisplayDevices)
      .set({
        status: "REVOKED",
        revokedAt: now,
      })
      .where(eq(tvDisplayDevices.id, existing.id))
      .returning({
        id: tvDisplayDevices.id,
        label: tvDisplayDevices.label,
        status: tvDisplayDevices.status,
        pairedByUserId: tvDisplayDevices.pairedByUserId,
        pairedAt: tvDisplayDevices.pairedAt,
        lastSeenAt: tvDisplayDevices.lastSeenAt,
        revokedAt: tvDisplayDevices.revokedAt,
        createdAt: tvDisplayDevices.createdAt,
      });

    if (updated === undefined) {
      throw new Error("Failed to update TV device during revocation");
    }

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolvePrimaryActorRole(actor),
      action: "TV_DEVICE_REVOKED",
      resourceType: "tv_display_device",
      resourceId: updated.id,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: {
        label: updated.label,
        previousStatus: existing.status,
      },
    });

    return updated;
  });
}
