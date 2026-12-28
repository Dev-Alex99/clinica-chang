import { resolve } from "node:path";
import { z } from "zod";
import { LocalFilesystemObjectStoreJanitor } from "./local-object-store-janitor";
import type { ObjectStoreJanitor } from "./object-store";

export const ATTACHMENT_BUCKET_NAME = "local-clinica-chang-attachments";

const attachmentStorageEnvSchema = z.object({
  ATTACHMENT_STORAGE_DIR: z.preprocess(
    (value) => (typeof value === "string" && value.trim().length === 0 ? undefined : value),
    z.string().trim().min(1).optional(),
  ),
});

type Environment = Readonly<Record<string, string | undefined>>;

/** Directory where local attachment objects live (`ATTACHMENT_STORAGE_DIR` or `storage/attachments`). */
export function resolveAttachmentStorageDir(env: Environment = process.env): string {
  const parsed = attachmentStorageEnvSchema.parse({
    ATTACHMENT_STORAGE_DIR: env.ATTACHMENT_STORAGE_DIR,
  });
  return parsed.ATTACHMENT_STORAGE_DIR ?? resolve(process.cwd(), "storage", "attachments");
}

/**
 * Maintenance access to the attachment store, for the operator CLI only (orphan
 * reconciliation). Never pass it to a route handler or business service.
 */
export function createAttachmentObjectStoreJanitor(
  env: Environment = process.env,
): ObjectStoreJanitor {
  return new LocalFilesystemObjectStoreJanitor(
    resolveAttachmentStorageDir(env),
    ATTACHMENT_BUCKET_NAME,
  );
}
