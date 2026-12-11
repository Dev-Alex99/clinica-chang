import { randomBytes } from "node:crypto";
import { and, desc, eq, gt, lte } from "drizzle-orm";
import { platformTransaction } from "@/db";
import type { PlatformDb, PlatformTx } from "@/db";
import { userRememberedDevices, users } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { recordPlatformAuditEvent } from "@/lib/audit/audit-service";
import { hashSessionToken } from "@/lib/auth/session";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { rememberedDeviceLabel } from "./device-label";

/** "Lembrar este dispositivo por 30 dias": absolute, never extended by use. */
export const REMEMBERED_DEVICE_TTL_DAYS = 30;
const REMEMBERED_DEVICE_TTL_MS = REMEMBERED_DEVICE_TTL_DAYS * 24 * 60 * 60 * 1000;
const DEVICE_TOKEN_BYTES = 32;

export interface RememberedDeviceGrant {
  readonly deviceId: string;
  /** Opaque cookie value; only its SHA-256 is stored. */
  readonly token: string;
  readonly expiresAt: Date;
}

/** The account as the login read it, before checking its password and second factor. */
export interface VerifiedAccountState {
  readonly userId: string;
  readonly email: string;
  readonly passwordHash: string;
  readonly mfaSecretEnc: Buffer | null;
}

export interface RememberedDeviceSummary {
  readonly id: string;
  readonly label: string;
  readonly createdAt: Date;
  readonly lastUsedAt: Date | null;
  readonly expiresAt: Date;
}

function sameSecret(left: Buffer | null, right: Buffer | null): boolean {
  return left === null || right === null ? left === right : left.equals(right);
}

/**
 * Remembers the browser of a login that just passed its second factor. Runs in the login's
 * transaction and locks the account row, so a password, e-mail or MFA change committed since the
 * login read the account (whose trigger forgets devices) makes it remember nothing: `null`.
 */
export async function rememberDevice(
  tx: PlatformTx,
  account: VerifiedAccountState,
  clientMeta: RequestClientMetadata,
  now: Date,
): Promise<RememberedDeviceGrant | null> {
  const [current] = await tx
    .select({
      email: users.email,
      passwordHash: users.passwordHash,
      mfaSecretEnc: users.mfaSecretEnc,
      mfaEnabled: users.mfaEnabled,
      isActive: users.isActive,
    })
    .from(users)
    .where(eq(users.id, account.userId))
    .for("share");
  const unchanged =
    current !== undefined &&
    current.isActive &&
    current.mfaEnabled &&
    current.email === account.email &&
    current.passwordHash === account.passwordHash &&
    sameSecret(current.mfaSecretEnc, account.mfaSecretEnc);
  if (!unchanged) {
    return null;
  }

  await tx
    .delete(userRememberedDevices)
    .where(
      and(
        eq(userRememberedDevices.userId, account.userId),
        lte(userRememberedDevices.expiresAt, now),
      ),
    );
  const deviceId = generateUuidV7();
  const token = randomBytes(DEVICE_TOKEN_BYTES).toString("base64url");
  const expiresAt = new Date(now.getTime() + REMEMBERED_DEVICE_TTL_MS);
  await tx.insert(userRememberedDevices).values({
    id: deviceId,
    userId: account.userId,
    tokenHash: hashSessionToken(token),
    label: rememberedDeviceLabel(clientMeta.userAgent),
    expiresAt,
    createdAt: now,
  });
  await recordPlatformAuditEvent(tx, {
    actorId: account.userId,
    action: "MFA_DEVICE_REMEMBERED",
    resourceType: "remembered_device",
    resourceId: deviceId,
    ipAddress: clientMeta.ipAddress,
    userAgent: clientMeta.userAgent,
    metadata: { expiresAt: expiresAt.toISOString() },
  });
  return { deviceId, token, expiresAt };
}

/**
 * Whether the browser's token is a live remembered device of this account; if so its use is
 * recorded (`last_used_at` and an audit event). A device of another account, expired or
 * forgotten, is not one.
 */
export async function redeemRememberedDevice(
  db: PlatformDb,
  userId: string,
  token: string,
  clientMeta: RequestClientMetadata,
  now: Date,
): Promise<boolean> {
  if (token.length === 0) {
    return false;
  }
  return platformTransaction(db, async (tx) => {
    const [device] = await tx
      .update(userRememberedDevices)
      .set({ lastUsedAt: now })
      .where(
        and(
          eq(userRememberedDevices.tokenHash, hashSessionToken(token)),
          eq(userRememberedDevices.userId, userId),
          gt(userRememberedDevices.expiresAt, now),
        ),
      )
      .returning({ id: userRememberedDevices.id });
    if (device === undefined) {
      return false;
    }
    await recordPlatformAuditEvent(tx, {
      actorId: userId,
      action: "MFA_REMEMBERED_DEVICE_USED",
      resourceType: "remembered_device",
      resourceId: device.id,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
    });
    return true;
  });
}

/** The account's live remembered devices, most recent first. */
export async function listRememberedDevices(
  db: PlatformDb,
  userId: string,
  now: Date,
): Promise<readonly RememberedDeviceSummary[]> {
  return db
    .select({
      id: userRememberedDevices.id,
      label: userRememberedDevices.label,
      createdAt: userRememberedDevices.createdAt,
      lastUsedAt: userRememberedDevices.lastUsedAt,
      expiresAt: userRememberedDevices.expiresAt,
    })
    .from(userRememberedDevices)
    .where(and(eq(userRememberedDevices.userId, userId), gt(userRememberedDevices.expiresAt, now)))
    .orderBy(desc(userRememberedDevices.createdAt), desc(userRememberedDevices.id));
}

/**
 * Forgets one device of the account (`deviceId` omitted: all of them) and audits each one
 * forgotten. Returns how many were forgotten; a device already gone, or of another account, is 0.
 */
export async function forgetRememberedDevices(
  db: PlatformDb,
  userId: string,
  deviceId: string | null,
  clientMeta: RequestClientMetadata,
): Promise<number> {
  return platformTransaction(db, async (tx) => {
    const forgotten = await tx
      .delete(userRememberedDevices)
      .where(
        and(
          eq(userRememberedDevices.userId, userId),
          deviceId === null ? undefined : eq(userRememberedDevices.id, deviceId),
        ),
      )
      .returning({ id: userRememberedDevices.id });
    for (const device of forgotten) {
      await recordPlatformAuditEvent(tx, {
        actorId: userId,
        action: "MFA_REMEMBERED_DEVICE_FORGOTTEN",
        resourceType: "remembered_device",
        resourceId: device.id,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: { scope: deviceId === null ? "all" : "one" },
      });
    }
    return forgotten.length;
  });
}
