/**
 * Object storage abstraction shared by attachments and issued clinical documents.
 *
 * Keys are opaque, never carry PHI, and are made of lowercase `/`-separated
 * segments, so a tenant namespace (e.g. a `clinic_id`) can be prefixed later.
 * Adapters: local filesystem today; S3 (`sa-east-1`, Object Lock) later.
 */
export interface ObjectStore {
  readonly bucketName: string;
  get(key: string): Promise<Uint8Array>;
}

/**
 * Write-once store for records that must never change once written (issued
 * PDFs). There is deliberately no `delete` and no overwrite: `putImmutable`
 * fails when the key already exists.
 */
export interface ImmutableObjectStore extends ObjectStore {
  putImmutable(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
}

export interface StoredObjectSummary {
  readonly key: string;
  readonly byteSize: number;
  readonly lastModified: Date;
}

/**
 * Operator-only maintenance access to a store: listing and removing objects that
 * no record references (orphans of a failed transaction). Only CLI composition
 * roots build one; business services never receive it, so the write-once
 * guarantee of `ImmutableObjectStore` holds for everything they do.
 */
export interface ObjectStoreJanitor {
  readonly bucketName: string;
  list(prefix: string): Promise<StoredObjectSummary[]>;
  remove(key: string): Promise<void>;
}

const OBJECT_KEY_SEGMENT = "[a-z0-9][a-z0-9_.-]*";
const OBJECT_KEY_REGEX = new RegExp(`^${OBJECT_KEY_SEGMENT}(/${OBJECT_KEY_SEGMENT})*$`);

export function isValidObjectKey(key: string): boolean {
  return key.length <= 512 && OBJECT_KEY_REGEX.test(key) && !key.split("/").includes("..");
}

export class InvalidObjectKeyError extends Error {
  constructor() {
    super("Invalid object storage key");
    this.name = "InvalidObjectKeyError";
  }
}

export class ObjectAlreadyExistsError extends Error {
  public readonly key: string;

  constructor(key: string) {
    super(`Object ${key} already exists and is immutable`);
    this.name = "ObjectAlreadyExistsError";
    this.key = key;
  }
}

export class ObjectNotFoundError extends Error {
  public readonly key: string;

  constructor(key: string) {
    super(`Object ${key} not found`);
    this.name = "ObjectNotFoundError";
    this.key = key;
  }
}
