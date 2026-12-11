import { LEGACY_CLINIC_ID } from "@/db/clinic-id";
import type { ClinicId } from "@/db/clinic-id";
import type { ImmutableObjectStore } from "./object-store";
import { InvalidObjectKeyError, isValidObjectKey } from "./object-store";

/** First segment of every key written since multi-tenancy: `clinics/<clinicId>/…` (spec 02, D8). */
const CLINIC_KEY_ROOT = "clinics";

/** Thrown before any I/O when a key does not belong to the clinic of the scope that uses it. */
export class ObjectKeyOutOfScopeError extends Error {
  constructor() {
    super("Object storage key does not belong to the current clinic");
    this.name = "ObjectKeyOutOfScopeError";
  }
}

function clinicKeyPrefix(clinicId: ClinicId): string {
  return `${CLINIC_KEY_ROOT}/${clinicId}/`;
}

/** Key of a new object of `clinicId`: `clinics/<clinicId>/<path>`. */
export function clinicObjectKey(clinicId: ClinicId, path: string): string {
  const key = `${clinicKeyPrefix(clinicId)}${path}`;
  if (!isValidObjectKey(key)) {
    throw new InvalidObjectKeyError();
  }
  return key;
}

/**
 * Whether `key` may be read in the scope of `clinicId`. Keys stored before multi-tenancy carry no
 * clinic prefix; every row that references them belongs to clinic nº 1, so only it may read them.
 */
export function objectKeyBelongsToClinic(clinicId: ClinicId, key: string): boolean {
  if (key.startsWith(`${CLINIC_KEY_ROOT}/`)) {
    return key.startsWith(clinicKeyPrefix(clinicId));
  }
  return clinicId === LEGACY_CLINIC_ID;
}

export function assertObjectKeyBelongsToClinic(clinicId: ClinicId, key: string): void {
  if (!objectKeyBelongsToClinic(clinicId, key)) {
    throw new ObjectKeyOutOfScopeError();
  }
}

/**
 * Write-once store seen from one clinic: new keys are built under the clinic's prefix, writes
 * outside it are refused, and a read of another clinic's key fails even if a row points to it.
 */
export interface ClinicObjectStore {
  readonly bucketName: string;
  readonly clinicId: ClinicId;
  /** Key for a new object at `path` (e.g. `documents/<id>/issued.pdf`) inside this clinic. */
  keyFor(path: string): string;
  get(key: string): Promise<Uint8Array>;
  putImmutable(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
}

export function scopeObjectStore(
  store: ImmutableObjectStore,
  clinicId: ClinicId,
): ClinicObjectStore {
  return {
    bucketName: store.bucketName,
    clinicId,
    keyFor: (path) => clinicObjectKey(clinicId, path),
    async get(key) {
      assertObjectKeyBelongsToClinic(clinicId, key);
      return store.get(key);
    },
    async putImmutable(key, bytes, contentType) {
      // New objects always carry the prefix; the legacy unprefixed form is read-only.
      if (!key.startsWith(clinicKeyPrefix(clinicId))) {
        throw new ObjectKeyOutOfScopeError();
      }
      await store.putImmutable(key, bytes, contentType);
    },
  };
}
