import { mkdir, readFile, writeFile } from "node:fs/promises";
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

/**
 * Local filesystem adapter: each object is created exclusively (`wx`) and
 * read-only, so neither the app nor a retry can overwrite an issued file.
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

  public async putImmutable(key: string, bytes: Uint8Array, _contentType: string): Promise<void> {
    const targetPath = this.resolveSafePath(key);
    await mkdir(dirname(targetPath), { recursive: true });
    try {
      await writeFile(targetPath, bytes, { flag: "wx", mode: READ_ONLY_FILE_MODE });
    } catch (error: unknown) {
      if (hasErrorCode(error, "EEXIST")) {
        throw new ObjectAlreadyExistsError(key);
      }
      throw error;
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
