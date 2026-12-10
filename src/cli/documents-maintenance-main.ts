import { closeDbPool } from "@/db";
import { createTenantScope } from "@/db/tenant-scope";
import {
  createDocumentObjectStore,
  createDocumentObjectStoreJanitor,
} from "@/lib/storage/document-object-store";
import { runDocumentsMaintenance } from "./documents-maintenance";
import type { DocumentsMaintenanceDependencies } from "./documents-maintenance";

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
  let deps: DocumentsMaintenanceDependencies;
  try {
    deps = {
      openScope: (clinicId) => createTenantScope(clinicId),
      documentStore: createDocumentObjectStore(),
      janitor: createDocumentObjectStoreJanitor(),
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
    process.stderr.write(`Documents maintenance failed: ${describeError(error)}\n`);
    process.exitCode = 1;
  } finally {
    await closeDbPool();
  }
}

void main();
