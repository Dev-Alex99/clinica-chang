import { createHash, randomBytes, randomInt } from "node:crypto";
import { desc, eq, lt, sql } from "drizzle-orm";
import { cookies } from "next/headers";
import { z } from "zod";
import { getPlatformDb } from "@/db";
import type { AppDatabase } from "@/db";
import { extractPgErrorCode } from "@/db/pg-error";
import { tvDisplayDevices, tvPairingRequests } from "@/db/schema";
import type { TvDeviceStatus } from "@/db/schema/enums";
import { locateTenantScope } from "@/db/tenant-scope";
import type { TenantScope } from "@/db/tenant-scope";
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

/** A TV still waiting for a clinic to pair it: it only knows its code. */
export interface PendingTvDevice {
  readonly status: "PENDING";
  readonly pairingCodeFormatted: string;
  readonly pairingExpiresAt: Date;
}

interface ClinicTvDeviceBase {
  readonly id: string;
  readonly label: string;
  /** Scope of the clinic that paired the TV, found by `locate_clinic_by_tv_device_token`. */
  readonly scope: TenantScope;
}

export interface PairedTvDevice extends ClinicTvDeviceBase {
  readonly status: "PAIRED";
}

export interface RevokedTvDevice extends ClinicTvDeviceBase {
  readonly status: "REVOKED";
}

/** A TV a clinic has paired (or since revoked), with that clinic's scope. */
export type ClinicTvDevice = PairedTvDevice | RevokedTvDevice;

export type TvDeviceLookup = PendingTvDevice | ClinicTvDevice;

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

const TV_DEVICE_SUMMARY_COLUMNS = {
  id: tvDisplayDevices.id,
  label: tvDisplayDevices.label,
  status: tvDisplayDevices.status,
  pairedByUserId: tvDisplayDevices.pairedByUserId,
  pairedAt: tvDisplayDevices.pairedAt,
  lastSeenAt: tvDisplayDevices.lastSeenAt,
  revokedAt: tvDisplayDevices.revokedAt,
  createdAt: tvDisplayDevices.createdAt,
} as const;

/**
 * Expired pairing requests are kept this long before a new request prunes them, measured on the
 * database clock. Pruning never uses the caller's clock: the requests are global, so a caller whose
 * clock runs ahead (another instance, a test pinned to another date) would delete codes still live
 * for the others.
 */
const PAIRING_REQUEST_PRUNE_GRACE_SECONDS = 60 * 60;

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

const UNIQUE_VIOLATION = "23505";

function resolvePrimaryActorRole(actor: AuthActor): string {
  if (actor.roles.includes("SECRETARY")) {
    return "SECRETARY";
  }
  if (actor.roles.includes("ADMIN")) {
    return "ADMIN";
  }
  return actor.roles[0] ?? "UNKNOWN";
}

function assertCanManageTvDevices(actor: AuthActor, action: "read" | "update" | "delete"): void {
  if (actor.isActive === false || !hasAnyRole(actor, TV_ADMIN_ROLES)) {
    throw new AuthorizationError({
      actorId: actor.userId,
      resource: "clinic_config",
      action,
      userMessagePtBr: "Apenas a recepção ou administração podem gerenciar TVs do painel.",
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
 * Creates a pairing request with an unambiguous 6-char code (displayed as `XXX-XXX`) and a
 * 256-bit opaque device token stored only as SHA-256. The request belongs to no clinic yet: it
 * lives in the global `tv_pairing_requests` until a clinic claims it by code.
 */
export async function requestTvPairing(
  database: AppDatabase = getPlatformDb(),
  now: Date = new Date(),
): Promise<RequestedTvPairing> {
  const expiresAt = new Date(now.getTime() + TV_PAIRING_TTL_MS);
  await database
    .delete(tvPairingRequests)
    .where(
      lt(
        tvPairingRequests.expiresAt,
        sql`now() - make_interval(secs => ${PAIRING_REQUEST_PRUNE_GRACE_SECONDS})`,
      ),
    );

  for (let attempt = 0; attempt < MAX_PAIRING_CODE_ATTEMPTS; attempt += 1) {
    const id = generateUuidV7();
    const normalizedCode = generatePairingCode();
    const rawToken = generateRawDeviceToken();

    try {
      await database.insert(tvPairingRequests).values({
        id,
        pairingCode: normalizedCode,
        deviceTokenHash: hashTvDeviceToken(rawToken),
        expiresAt,
      });

      return {
        id,
        rawToken,
        pairingCodeFormatted: formatPairingCode(normalizedCode),
        expiresAt,
      };
    } catch (error: unknown) {
      if (
        extractPgErrorCode(error) === UNIQUE_VIOLATION &&
        attempt < MAX_PAIRING_CODE_ATTEMPTS - 1
      ) {
        continue;
      }
      throw error;
    }
  }

  throw new Error("Unable to generate unique TV pairing code after maximum attempts");
}

/**
 * Resolves a TV by its opaque token (SHA-256 hashed). A paired or revoked TV is found through
 * `locate_clinic_by_tv_device_token` and read in its clinic's scope; otherwise the token may
 * still be a pending pairing request. Returns `null` for an unknown token, an expired request,
 * a TV idle for too long, or a TV whose clinic is suspended.
 */
export async function getTvDeviceByToken(
  rawToken: string,
  database: AppDatabase = getPlatformDb(),
  now: Date = new Date(),
): Promise<TvDeviceLookup | null> {
  if (rawToken.trim().length === 0) {
    return null;
  }

  const tokenHash = hashTvDeviceToken(rawToken);
  const scope = await locateTenantScope("tvDeviceToken", tokenHash, database);
  if (scope !== null) {
    const [row] = await scope.run((tx) =>
      tx
        .select({
          id: tvDisplayDevices.id,
          status: tvDisplayDevices.status,
          label: tvDisplayDevices.label,
          lastSeenAt: tvDisplayDevices.lastSeenAt,
        })
        .from(tvDisplayDevices)
        .where(eq(tvDisplayDevices.deviceTokenHash, tokenHash))
        .limit(1),
    );
    if (row === undefined || row.status === "PENDING") {
      return null;
    }
    if (
      row.status === "PAIRED" &&
      row.lastSeenAt !== null &&
      now.getTime() - row.lastSeenAt.getTime() > TV_DEVICE_IDLE_EXPIRY_MS
    ) {
      return null;
    }
    return { status: row.status, id: row.id, label: row.label, scope };
  }

  const [request] = await database
    .select({ pairingCode: tvPairingRequests.pairingCode, expiresAt: tvPairingRequests.expiresAt })
    .from(tvPairingRequests)
    .where(eq(tvPairingRequests.deviceTokenHash, tokenHash))
    .limit(1);
  if (request === undefined || request.expiresAt.getTime() < now.getTime()) {
    return null;
  }
  return {
    status: "PENDING",
    pairingCodeFormatted: formatPairingCode(request.pairingCode),
    pairingExpiresAt: request.expiresAt,
  };
}

/**
 * Reads the `cc_tv_device` HttpOnly cookie from the current Next.js request
 * and resolves the TV (or `null`).
 */
export async function getCurrentTvDevice(
  database: AppDatabase = getPlatformDb(),
  now: Date = new Date(),
): Promise<TvDeviceLookup | null> {
  const cookieStore = await cookies();
  const rawToken = cookieStore.get(TV_DEVICE_COOKIE_NAME)?.value;
  if (rawToken === undefined || rawToken.trim().length === 0) {
    return null;
  }

  return getTvDeviceByToken(rawToken, database, now);
}

/** True while the TV is still paired in its clinic (it may have been revoked since it was resolved). */
export async function isTvDeviceStillPaired(device: ClinicTvDevice): Promise<boolean> {
  const [row] = await device.scope.run((tx) =>
    tx
      .select({ status: tvDisplayDevices.status })
      .from(tvDisplayDevices)
      .where(eq(tvDisplayDevices.id, device.id))
      .limit(1),
  );
  return row?.status === "PAIRED";
}

/**
 * Updates `lastSeenAt` for a paired TV device, in its clinic.
 */
export async function touchTvDeviceLastSeen(
  device: ClinicTvDevice,
  now: Date = new Date(),
): Promise<void> {
  await device.scope.run((tx) =>
    tx.update(tvDisplayDevices).set({ lastSeenAt: now }).where(eq(tvDisplayDevices.id, device.id)),
  );
}

/**
 * Lists the clinic's active `PAIRED` TV devices ordered by `pairedAt DESC`.
 * Restricted to `SECRETARY` and `ADMIN`. Never exposes `deviceTokenHash`.
 */
export async function listTvDevices(
  scope: TenantScope,
  actor: AuthActor,
): Promise<TvDeviceSummary[]> {
  assertCanManageTvDevices(actor, "read");

  return scope.run((tx) =>
    tx
      .select(TV_DEVICE_SUMMARY_COLUMNS)
      .from(tvDisplayDevices)
      .where(eq(tvDisplayDevices.status, "PAIRED"))
      .orderBy(desc(tvDisplayDevices.pairedAt), desc(tvDisplayDevices.createdAt)),
  );
}

/**
 * Pairs the TV showing `code` (case/hyphen-insensitive) with the scope's clinic: the pending
 * request is locked `FOR UPDATE`, becomes this clinic's `tv_display_devices` row with the same
 * token hash, and is deleted, so no other clinic can claim the TV afterwards. Unknown or already
 * claimed codes answer 404, expired ones 410. Writes a fail-closed `TV_DEVICE_PAIRED` audit event.
 */
export async function pairTvDeviceByCode(
  scope: TenantScope,
  actor: AuthActor,
  rawInput: unknown,
  clientMeta: RequestClientMetadata = { ipAddress: null, userAgent: null },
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

  return scope.run(async (tx) => {
    const [request] = await tx
      .select({
        id: tvPairingRequests.id,
        deviceTokenHash: tvPairingRequests.deviceTokenHash,
        expiresAt: tvPairingRequests.expiresAt,
      })
      .from(tvPairingRequests)
      .where(eq(tvPairingRequests.pairingCode, normalizedCode))
      .for("update")
      .limit(1);

    if (request === undefined) {
      throw new TvPairingCodeError({
        statusCode: 404,
        code: "TV_PAIRING_CODE_NOT_FOUND",
        message: "TV pairing code not found",
      });
    }

    if (request.expiresAt.getTime() < now.getTime()) {
      throw new TvPairingCodeError({
        statusCode: 410,
        code: "TV_PAIRING_CODE_EXPIRED",
        message: "TV pairing code is expired",
      });
    }

    const [paired] = await tx
      .insert(tvDisplayDevices)
      .values({
        id: generateUuidV7(),
        deviceTokenHash: request.deviceTokenHash,
        label: parsed.label ?? DEFAULT_TV_DEVICE_LABEL,
        status: "PAIRED",
        pairingExpiresAt: request.expiresAt,
        pairedByUserId: actor.userId,
        pairedAt: now,
        lastSeenAt: now,
      })
      .returning(TV_DEVICE_SUMMARY_COLUMNS);

    if (paired === undefined) {
      throw new Error("TV device insert returned no row during pairing");
    }

    await tx.delete(tvPairingRequests).where(eq(tvPairingRequests.id, request.id));

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolvePrimaryActorRole(actor),
      action: "TV_DEVICE_PAIRED",
      resourceType: "tv_display_device",
      resourceId: paired.id,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: {
        label: paired.label,
      },
    });

    return paired;
  });
}

/**
 * Revokes one of the clinic's TV devices by ID, immediately invalidating its access to
 * `/api/v1/painel/calls` and `/api/v1/encounters/stream`, and writes a fail-closed
 * `TV_DEVICE_REVOKED` audit event. Another clinic's TV is not found.
 */
export async function revokeTvDevice(
  scope: TenantScope,
  actor: AuthActor,
  id: string,
  clientMeta: RequestClientMetadata = { ipAddress: null, userAgent: null },
  now: Date = new Date(),
): Promise<TvDeviceSummary> {
  assertCanManageTvDevices(actor, "delete");

  const parsedId = tvDeviceIdSchema.parse(id);

  return scope.run(async (tx) => {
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
      .returning(TV_DEVICE_SUMMARY_COLUMNS);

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
