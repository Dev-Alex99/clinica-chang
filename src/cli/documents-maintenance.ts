import { parseArgs } from "node:util";
import { z } from "zod";
import type { AppDatabase } from "@/db";
import { backfillMissingDocumentPdfs } from "@/lib/documents/backfill-document-pdfs";
import {
  DEFAULT_ORPHAN_MIN_AGE_MS,
  reconcileOrphanDocumentObjects,
} from "@/lib/documents/reconcile-document-objects";
import type { ImmutableObjectStore, ObjectStoreJanitor } from "@/lib/storage/object-store";

export interface TextSink {
  write(text: string): void;
}

export interface DocumentsMaintenanceDependencies {
  readonly db: AppDatabase;
  readonly documentStore: ImmutableObjectStore;
  readonly janitor: ObjectStoreJanitor;
  readonly stdout: TextSink;
  readonly stderr: TextSink;
}

export const DOCUMENTS_MAINTENANCE_USAGE = `Usage:
  documents-maintenance backfill-pdfs [--document-id <uuid>]...
      Archives a LEGACY_REGENERATED_PDF for every issued document without a stored
      PDF (or only the given ones). Idempotent: a second run archives nothing.
  documents-maintenance reconcile-orphans [--apply] [--min-age-minutes <n>]
      Lists stored document objects that no clinical_document_files row references.
      Deletes them only with --apply. Objects younger than --min-age-minutes
      (default ${DEFAULT_ORPHAN_MIN_AGE_MS / 60_000}) are never reported.
`;

const EXIT_OK = 0;
const EXIT_FAILURES = 1;
const EXIT_USAGE = 2;

const backfillArgsSchema = z.object({
  documentIds: z.array(z.string().uuid()).optional(),
});

const reconcileArgsSchema = z.object({
  apply: z.boolean(),
  minAgeMinutes: z.coerce.number().int().min(0).optional(),
});

class UsageError extends Error {
  constructor() {
    super("Invalid documents maintenance arguments");
    this.name = "UsageError";
  }
}

function parseCommandArgs(argv: readonly string[]) {
  try {
    return parseArgs({
      args: [...argv],
      allowPositionals: true,
      strict: true,
      options: {
        "document-id": { type: "string", multiple: true },
        apply: { type: "boolean", default: false },
        "min-age-minutes": { type: "string" },
      },
    });
  } catch {
    throw new UsageError();
  }
}

function parseOrUsage<T>(schema: z.ZodType<T>, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    throw new UsageError();
  }
  return parsed.data;
}

async function runBackfill(
  values: ReturnType<typeof parseCommandArgs>["values"],
  deps: DocumentsMaintenanceDependencies,
): Promise<number> {
  if (values.apply || values["min-age-minutes"] !== undefined) {
    throw new UsageError();
  }
  const { documentIds } = parseOrUsage(backfillArgsSchema, { documentIds: values["document-id"] });
  const result = await backfillMissingDocumentPdfs(
    deps.documentStore,
    deps.db,
    documentIds === undefined ? {} : { documentIds },
  );
  deps.stdout.write(
    `Document PDF backfill: ${result.backfilled.length} archived, ${result.failed.length} failed\n`,
  );
  for (const documentId of result.backfilled) {
    deps.stdout.write(`  archived documentId=${documentId}\n`);
  }
  for (const failure of result.failed) {
    deps.stderr.write(`  failed documentId=${failure.documentId} error=${failure.errorName}\n`);
  }
  return result.failed.length > 0 ? EXIT_FAILURES : EXIT_OK;
}

async function runReconcile(
  values: ReturnType<typeof parseCommandArgs>["values"],
  deps: DocumentsMaintenanceDependencies,
): Promise<number> {
  if (values["document-id"] !== undefined) {
    throw new UsageError();
  }
  const { apply, minAgeMinutes } = parseOrUsage(reconcileArgsSchema, {
    apply: values.apply,
    minAgeMinutes: values["min-age-minutes"],
  });
  const report = await reconcileOrphanDocumentObjects(
    deps.janitor,
    { apply, ...(minAgeMinutes === undefined ? {} : { minAgeMs: minAgeMinutes * 60_000 }) },
    deps.db,
  );
  for (const orphan of report.orphans) {
    deps.stdout.write(
      `  orphan key=${orphan.key} bytes=${orphan.byteSize} modified=${orphan.lastModified.toISOString()}\n`,
    );
  }
  deps.stdout.write(
    `Document object reconciliation (${deps.janitor.bucketName}): ${report.scanned} scanned, ` +
      `${report.orphans.length} orphan(s), ${report.deleted.length} deleted, ` +
      `${report.recentUnreferenced} too recent to judge\n`,
  );
  if (!apply) {
    deps.stdout.write("Dry run: nothing deleted. Re-run with --apply to delete.\n");
  }
  return EXIT_OK;
}

/**
 * Operator commands for the issued-document store, run from the production
 * image (`node /app/docker/documents-maintenance.cjs <command>`) or with
 * `pnpm documents:<command>`. Prints only counts, opaque keys and technical
 * IDs (no PHI). Returns the process exit code.
 */
export async function runDocumentsMaintenance(
  argv: readonly string[],
  deps: DocumentsMaintenanceDependencies,
): Promise<number> {
  try {
    const { values, positionals } = parseCommandArgs(argv);
    if (positionals.length !== 1) {
      throw new UsageError();
    }
    switch (positionals[0]) {
      case "backfill-pdfs":
        return await runBackfill(values, deps);
      case "reconcile-orphans":
        return await runReconcile(values, deps);
      default:
        throw new UsageError();
    }
  } catch (error: unknown) {
    if (error instanceof UsageError) {
      deps.stderr.write(DOCUMENTS_MAINTENANCE_USAGE);
      return EXIT_USAGE;
    }
    throw error;
  }
}
