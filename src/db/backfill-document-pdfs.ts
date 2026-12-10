import { backfillMissingDocumentPdfs } from "@/lib/documents/backfill-document-pdfs";
import { createDocumentObjectStore } from "@/lib/storage/document-object-store";
import { closeDbPool, getDb } from "./index";

/**
 * `pnpm documents:backfill-pdfs`: archives a `LEGACY_REGENERATED_PDF` for every
 * clinical document issued before PDFs were stored. Safe to run repeatedly.
 * Prints only counts and technical IDs (no PHI).
 */
async function main(): Promise<void> {
  const result = await backfillMissingDocumentPdfs(createDocumentObjectStore(), getDb());
  process.stdout.write(
    `Document PDF backfill: ${result.backfilled.length} archived, ${result.failed.length} failed\n`,
  );
  for (const failure of result.failed) {
    process.stderr.write(`  failed documentId=${failure.documentId} error=${failure.errorName}\n`);
  }
  if (result.failed.length > 0) {
    process.exitCode = 1;
  }
}

main()
  .catch((error: unknown) => {
    process.stderr.write(
      `Document PDF backfill failed: ${error instanceof Error ? error.name : "UnknownError"}\n`,
    );
    process.exitCode = 1;
  })
  .finally(async () => {
    await closeDbPool();
  });
