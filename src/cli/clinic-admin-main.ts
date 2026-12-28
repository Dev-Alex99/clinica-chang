import { resolveAttachmentStorageDir } from "@/lib/storage/attachment-object-store";
import { resolveDocumentStorageDir } from "@/lib/storage/document-object-store";
import { runClinicAdmin } from "./clinic-admin";
import { MissingOwnerCredentialsError, openOwnerDatabase } from "./owner-database";

/** Error name and, for system and driver errors, their code; never the message (may carry PII). */
function describeError(error: unknown): string {
  if (!(error instanceof Error)) {
    return "UnknownError";
  }
  const code = "code" in error && typeof error.code === "string" ? ` (${error.code})` : "";
  return `${error.name}${code}`;
}

/** The whole of stdin; empty when it is a terminal, so a command that needs input never waits. */
async function readStdin(): Promise<string> {
  if (process.stdin.isTTY === true) {
    return "";
  }
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  return Buffer.concat(chunks).toString("utf8");
}

/**
 * Entry point of the clinic admin CLI. Bundled by `pnpm build:cli` into
 * `.next/cli/clinic-admin.cjs`, which the production image ships as
 * `/app/docker/clinic-admin.cjs` (no `tsx` needed there).
 */
async function main(): Promise<void> {
  let owner: ReturnType<typeof openOwnerDatabase>;
  try {
    owner = openOwnerDatabase(process.env);
  } catch (error: unknown) {
    process.stderr.write(
      `Clinic admin could not start: ${error instanceof MissingOwnerCredentialsError ? error.message : describeError(error)}\n`,
    );
    process.exitCode = 1;
    return;
  }

  try {
    process.exitCode = await runClinicAdmin(process.argv.slice(2), {
      owner: owner.db,
      stdout: process.stdout,
      stderr: process.stderr,
      readInput: readStdin,
      documentStorageDir: resolveDocumentStorageDir(process.env),
      attachmentStorageDir: resolveAttachmentStorageDir(process.env),
    });
  } catch (error: unknown) {
    process.stderr.write(`Clinic admin failed: ${describeError(error)}\n`);
    process.exitCode = 1;
  } finally {
    await owner.end();
  }
}

void main();
