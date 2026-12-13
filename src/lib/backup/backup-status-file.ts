import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { logger } from "@/lib/logger";
import { assessBackupFreshness, parseBackupStatus, type BackupFreshness } from "./backup-freshness";

/**
 * The status file the backup sidecar rewrites after every run. In production a volume of its own,
 * holding only this file, is mounted read-only at `/app/storage/backup-status` (docs/09).
 */
function backupStatusFilePath(): string {
  return (
    process.env.BACKUP_STATUS_FILE ??
    resolve(process.cwd(), "storage", "backup-status", "status.json")
  );
}

function isMissingFile(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

async function readBackupStatusJson(): Promise<unknown> {
  try {
    const text = await readFile(backupStatusFilePath(), "utf8");
    const parsed: unknown = JSON.parse(text);
    return parsed;
  } catch (error: unknown) {
    if (!isMissingFile(error)) {
      logger.warn("Backup status file could not be read", {
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
    }
    return null;
  }
}

/** The freshness of the last good backup at `now`; `unknown` when the sidecar left no status. */
export async function readBackupFreshness(now: Date = new Date()): Promise<BackupFreshness> {
  const json = await readBackupStatusJson();
  const status = json === null ? null : parseBackupStatus(json);
  if (json !== null && status === null) {
    logger.warn("Backup status file is not in the sidecar's format");
  }
  return assessBackupFreshness(status, now);
}
