import { randomUUID } from "node:crypto";
import { link, mkdir, open, readFile, unlink } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import type { ImmutableObjectStore } from "./object-store";
import {
  InvalidObjectKeyError,
  isValidObjectKey,
  ObjectAlreadyExistsError,
  ObjectNotFoundError,
} from "./object-store";

const READ_ONLY_FILE_MODE = 0o444;

export function hasErrorCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}

/** Absolute path of `key` under `baseDir`; rejects keys that are invalid or escape it. */
export function resolveObjectPath(baseDir: string, key: string): string {
  if (!isValidObjectKey(key)) {
    throw new InvalidObjectKeyError();
  }
  const fullPath = resolve(baseDir, key);
  if (!fullPath.startsWith(`${baseDir}${sep}`)) {
    throw new InvalidObjectKeyError();
  }
  return fullPath;
}

/** Flushes a directory entry (a new link) to disk. */
async function syncDirectory(directory: string): Promise<void> {
  const handle = await open(directory, "r");
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

/**
 * Local filesystem adapter: each object is read-only and published atomically,
 * so neither the app nor a retry can overwrite an issued file, and a crash never
 * leaves a partial file under the object's key.
 */
export class LocalFilesystemObjectStore implements ImmutableObjectStore {
  public readonly bucketName: string;
  private readonly baseDir: string;

  constructor(baseDir: string, bucketName: string) {
    this.baseDir = resolve(baseDir);
    this.bucketName = bucketName;
  }

  private resolveSafePath(key: string): string {
    return resolveObjectPath(this.baseDir, key);
  }

  /**
   * Writes and fsyncs a temporary file in the target directory, publishes it with
   * `link` (which fails atomically with `EEXIST` when the key exists), then removes
   * the temporary name and fsyncs the directory. A crash leaves at most an unreferenced
   * `*.partial` file, which the orphan reconciliation removes.
   */
  public async putImmutable(key: string, bytes: Uint8Array, _contentType: string): Promise<void> {
    const targetPath = this.resolveSafePath(key);
    const directory = dirname(targetPath);
    const temporaryPath = `${targetPath}.${randomUUID()}.partial`;
    await mkdir(directory, { recursive: true });
    const handle = await open(temporaryPath, "wx", READ_ONLY_FILE_MODE);
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await link(temporaryPath, targetPath);
    } catch (error: unknown) {
      if (hasErrorCode(error, "EEXIST")) {
        throw new ObjectAlreadyExistsError(key);
      }
      throw error;
    } finally {
      await unlink(temporaryPath);
      await syncDirectory(directory);
    }
  }

  public async get(key: string): Promise<Uint8Array> {
    const targetPath = this.resolveSafePath(key);
    try {
      const buffer = await readFile(targetPath);
      return new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength);
    } catch (error: unknown) {
      if (hasErrorCode(error, "ENOENT")) {
        throw new ObjectNotFoundError(key);
      }
      throw error;
    }
  }
}
