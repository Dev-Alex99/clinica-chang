import { readdir, rmdir, stat, unlink } from "node:fs/promises";
import type { Dirent } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { hasErrorCode, resolveObjectPath } from "./local-object-store";
import type { ObjectStoreJanitor, StoredObjectSummary } from "./object-store";
import { isValidObjectKey, ObjectNotFoundError } from "./object-store";

/**
 * Maintenance adapter over the same directory as `LocalFilesystemObjectStore`.
 * Removing a read-only (0444) file only needs write access to its directory.
 */
export class LocalFilesystemObjectStoreJanitor implements ObjectStoreJanitor {
  public readonly bucketName: string;
  private readonly baseDir: string;

  constructor(baseDir: string, bucketName: string) {
    this.baseDir = resolve(baseDir);
    this.bucketName = bucketName;
  }

  private async readDirectory(directory: string): Promise<Dirent[]> {
    try {
      return await readdir(directory, { withFileTypes: true });
    } catch (error: unknown) {
      if (hasErrorCode(error, "ENOENT")) {
        return [];
      }
      throw error;
    }
  }

  private async walk(directory: string): Promise<StoredObjectSummary[]> {
    const summaries: StoredObjectSummary[] = [];
    for (const entry of await this.readDirectory(directory)) {
      const fullPath = join(directory, entry.name);
      if (entry.isDirectory()) {
        summaries.push(...(await this.walk(fullPath)));
        continue;
      }
      const key = relative(this.baseDir, fullPath).split(sep).join("/");
      if (!entry.isFile() || !isValidObjectKey(key)) {
        continue;
      }
      const stats = await stat(fullPath);
      summaries.push({ key, byteSize: stats.size, lastModified: stats.mtime });
    }
    return summaries;
  }

  /** Every object stored under the `prefix` key segments, sorted by key. */
  public async list(prefix: string): Promise<StoredObjectSummary[]> {
    const summaries = await this.walk(resolveObjectPath(this.baseDir, prefix));
    return summaries.sort((left, right) => left.key.localeCompare(right.key));
  }

  public async remove(key: string): Promise<void> {
    const targetPath = resolveObjectPath(this.baseDir, key);
    try {
      await unlink(targetPath);
    } catch (error: unknown) {
      if (hasErrorCode(error, "ENOENT")) {
        throw new ObjectNotFoundError(key);
      }
      throw error;
    }
    // Drop the per-document directory once it is empty; keep it otherwise.
    try {
      await rmdir(dirname(targetPath));
    } catch (error: unknown) {
      if (!hasErrorCode(error, "ENOTEMPTY") && !hasErrorCode(error, "EEXIST")) {
        throw error;
      }
    }
  }
}
