import { statfs } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { logger } from "@/lib/logger";
import { resolveAttachmentStorageDir } from "./attachment-object-store";
import { hasErrorCode } from "./local-object-store";

/** Public status of the data volume reported by `/api/health` (ticket 06). */
export type StorageDiskStatus = "ok" | "low" | "critical" | "unknown";

export interface StorageDiskSpace {
  readonly status: StorageDiskStatus;
  readonly freeBytes: number | null;
  readonly totalBytes: number | null;
}

export const CRITICAL_FREE_BYTES = 512 * 1024 * 1024; // 512 MiB
export const LOW_FREE_BYTES = 2 * 1024 * 1024 * 1024; // 2 GiB
const CRITICAL_FREE_RATIO = 0.05;
const LOW_FREE_RATIO = 0.15;

export interface StatFsResult {
  readonly bsize: number;
  readonly blocks: number;
  readonly bavail: number;
}

export type StatFsFn = (targetPath: string) => Promise<StatFsResult>;

/** Walks up to the closest existing ancestor when the configured storage directory is not created yet. */
async function statExistingFilesystem(
  startPath: string,
  statFsFn: StatFsFn,
): Promise<StatFsResult> {
  let current = resolve(startPath);
  for (;;) {
    try {
      return await statFsFn(current);
    } catch (error: unknown) {
      const parent = dirname(current);
      if (!hasErrorCode(error, "ENOENT") || parent === current) {
        throw error;
      }
      current = parent;
    }
  }
}

export function classifyDiskSpace(freeBytes: number, totalBytes: number): StorageDiskStatus {
  const ratio = totalBytes > 0 ? freeBytes / totalBytes : 1;
  if (freeBytes <= CRITICAL_FREE_BYTES || ratio < CRITICAL_FREE_RATIO) {
    return "critical";
  }
  if (freeBytes <= LOW_FREE_BYTES || ratio < LOW_FREE_RATIO) {
    return "low";
  }
  return "ok";
}

/**
 * Reads free and total space on the filesystem backing the data volume (`ATTACHMENT_STORAGE_DIR`).
 * Never exposes filesystem paths and never throws: errors degrade to `"unknown"` with a warning log.
 */
export async function readStorageDiskSpace(
  options: {
    readonly targetPath?: string;
    readonly statFsFn?: StatFsFn;
  } = {},
): Promise<StorageDiskSpace> {
  const targetPath = options.targetPath ?? resolveAttachmentStorageDir();
  const statFsFn = options.statFsFn ?? statfs;
  try {
    const stats = await statExistingFilesystem(targetPath, statFsFn);
    const freeBytes = Math.max(0, Math.floor(stats.bavail * stats.bsize));
    const totalBytes = Math.max(0, Math.floor(stats.blocks * stats.bsize));
    return {
      status: classifyDiskSpace(freeBytes, totalBytes),
      freeBytes,
      totalBytes,
    };
  } catch (error: unknown) {
    logger.warn("Storage disk space check failed", {
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return { status: "unknown", freeBytes: null, totalBytes: null };
  }
}
