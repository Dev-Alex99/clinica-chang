import { resolve } from "node:path";
import { z } from "zod";
import { LocalFilesystemObjectStore } from "./local-object-store";
import { LocalFilesystemObjectStoreJanitor } from "./local-object-store-janitor";
import type { ImmutableObjectStore, ObjectStoreJanitor } from "./object-store";

const DOCUMENT_BUCKET_NAME = "local-clinica-chang-documents";

const documentStorageEnvSchema = z.object({
  DOCUMENT_STORAGE_DIR: z.preprocess(
    (value) => (typeof value === "string" && value.trim().length === 0 ? undefined : value),
    z.string().trim().min(1).optional(),
  ),
});

/**
 * Composition root for the store of issued clinical document PDFs. Route handlers
 * and CLI commands call it and inject the result into the document services;
 * business code never reaches for it. Holds no state, so it is safe per request.
 */
type Environment = Readonly<Record<string, string | undefined>>;

export function resolveDocumentStorageDir(env: Environment = process.env): string {
  const parsed = documentStorageEnvSchema.parse({ DOCUMENT_STORAGE_DIR: env.DOCUMENT_STORAGE_DIR });
  return parsed.DOCUMENT_STORAGE_DIR ?? resolve(process.cwd(), "storage", "documents");
}

export function createDocumentObjectStore(env: Environment = process.env): ImmutableObjectStore {
  return new LocalFilesystemObjectStore(resolveDocumentStorageDir(env), DOCUMENT_BUCKET_NAME);
}

/**
 * Maintenance access to the same store, for the operator CLI only (orphan
 * reconciliation). Never pass it to a route handler or business service.
 */
export function createDocumentObjectStoreJanitor(
  env: Environment = process.env,
): ObjectStoreJanitor {
  return new LocalFilesystemObjectStoreJanitor(
    resolveDocumentStorageDir(env),
    DOCUMENT_BUCKET_NAME,
  );
}
