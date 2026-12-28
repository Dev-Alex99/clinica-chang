import { NextResponse } from "next/server";
import { readPlatformRuntimeRole } from "@/db";
import { UnrestrictedDatabaseRoleError, type RuntimeRole } from "@/db/runtime-role";
import { readBackupFreshness } from "@/lib/backup/backup-status-file";
import { logger } from "@/lib/logger";
import { checkPsychologyEncryptionHealth } from "@/lib/psychology/crypto";
import { readStorageDiskSpace } from "@/lib/storage/disk-space";

export const dynamic = "force-dynamic";

/**
 * Healthy only when the database answers as a role bound by Row-Level Security: a superuser or
 * BYPASSRLS connection would see every clinic's rows, so it reports 503 (spec 02, ticket 16).
 * The answer is public, so it names no role; a role that bypasses RLS is named in the server log.
 *
 * `backup` says whether the last good copy is late (over 26 h) or the last run failed, and its age
 * in whole hours. It never changes the HTTP status: the container healthcheck reads that, and
 * restarting the app would not fix a backup (ticket 10/03). Size, times and the off-site setting
 * are shown only to ADMIN, in Administração.
 */
export async function GET() {
  const [backup, storage] = await Promise.all([readBackupFreshness(), readStorageDiskSpace()]);
  let role: RuntimeRole | null = null;
  try {
    role = await readPlatformRuntimeRole();
  } catch (error: unknown) {
    if (error instanceof UnrestrictedDatabaseRoleError) {
      logger.error("Health check found a database role that bypasses Row-Level Security", {
        role: error.role,
      });
    } else {
      logger.error("Health check could not reach the database", {
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
    }
  }

  const psychologyEncryption = checkPsychologyEncryptionHealth();
  if (!psychologyEncryption.ok) {
    logger.error("Health check failed to verify psychology encryption key", {
      keyId: psychologyEncryption.keyId,
      errorCode: psychologyEncryption.errorCode,
    });
  }

  const isHealthy = role !== null && role.rlsEnforced && psychologyEncryption.ok;
  if (role !== null && !role.rlsEnforced) {
    logger.error("Health check found a database role that bypasses Row-Level Security", {
      role: role.name,
    });
  }

  return NextResponse.json(
    {
      status: isHealthy ? "ok" : "unavailable",
      service: "clinica-chang",
      database: { rlsEnforced: role?.rlsEnforced ?? false },
      backup: { status: backup.state, lastSuccessAgeHours: backup.lastSuccessAgeHours },
      psychologyEncryption: { ok: psychologyEncryption.ok },
      storage,
      timestamp: new Date().toISOString(),
    },
    { status: isHealthy ? 200 : 503, headers: { "Cache-Control": "no-store" } },
  );
}
