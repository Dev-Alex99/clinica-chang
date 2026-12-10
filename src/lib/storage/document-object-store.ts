import { resolve } from "node:path";
import { z } from "zod";
import { LocalFilesystemObjectStore } from "./local-object-store";
import type { ImmutableObjectStore } from "./object-store";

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
export function createDocumentObjectStore(
  env: Readonly<Record<string, string | undefined>> = process.env,
): ImmutableObjectStore {
  const parsed = documentStorageEnvSchema.parse({ DOCUMENT_STORAGE_DIR: env.DOCUMENT_STORAGE_DIR });
  const baseDir = parsed.DOCUMENT_STORAGE_DIR ?? resolve(process.cwd(), "storage", "documents");
  return new LocalFilesystemObjectStore(baseDir, "local-clinica-chang-documents");
}
