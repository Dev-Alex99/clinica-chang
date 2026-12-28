import { closeDbPool } from "@/db";
import { createTenantScope } from "@/db/tenant-scope";
import { createAttachmentObjectStoreJanitor } from "@/lib/storage/attachment-object-store";
import {
  createDocumentObjectStore,
  createDocumentObjectStoreJanitor,
} from "@/lib/storage/document-object-store";
import { listClinics } from "@/lib/platform/clinic-operations";
import { runDocumentsMaintenance } from "./documents-maintenance";
import type { DocumentsMaintenanceDependencies } from "./documents-maintenance";
import { MissingOwnerCredentialsError, openOwnerDatabase } from "./owner-database";

/** Error name and, for system and driver errors, their code; never the message (may carry PHI). */
function describeError(error: unknown): string {
  if (!(error instanceof Error)) {
    return "UnknownError";
  }
  const code = "code" in error && typeof error.code === "string" ? ` (${error.code})` : "";
  return `${error.name}${code}`;
}

/**
 * Entry point of the documents maintenance CLI. Bundled by `pnpm build:cli`
 * into `.next/cli/documents-maintenance.cjs`, which the production image ships
 * as `/app/docker/documents-maintenance.cjs` (no `tsx` needed there).
 */
async function main(): Promise<void> {
  // Opened only for --all-clinics: listing every clinic needs the owner's credentials.
  const ownerHandles: ReturnType<typeof openOwnerDatabase>[] = [];
  let deps: DocumentsMaintenanceDependencies;
  try {
    deps = {
      openScope: (clinicId) => createTenantScope(clinicId),
      listClinics: async () => {
        const owner = openOwnerDatabase(process.env);
        ownerHandles.push(owner);
        return (await listClinics(owner.db)).map((clinic) => clinic.clinicId);
      },
      documentStore: createDocumentObjectStore(),
      janitor: createDocumentObjectStoreJanitor(),
      attachmentJanitor: createAttachmentObjectStoreJanitor(),
      stdout: process.stdout,
      stderr: process.stderr,
    };
  } catch (error: unknown) {
    // Configuration errors name the missing variables, never their values.
    process.stderr.write(
      `Documents maintenance could not start: ${error instanceof Error ? error.message : "UnknownError"}\n`,
    );
    process.exitCode = 1;
    return;
  }

  try {
    process.exitCode = await runDocumentsMaintenance(process.argv.slice(2), deps);
  } catch (error: unknown) {
    const detail =
      error instanceof MissingOwnerCredentialsError ? error.message : describeError(error);
    process.stderr.write(`Documents maintenance failed: ${detail}\n`);
    process.exitCode = 1;
  } finally {
    for (const owner of ownerHandles) {
      await owner.end();
    }
    await closeDbPool();
  }
}

void main();
