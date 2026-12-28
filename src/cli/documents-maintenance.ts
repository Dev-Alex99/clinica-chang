import { parseArgs } from "node:util";
import { z } from "zod";
import { parseClinicId } from "@/db/clinic-id";
import type { ClinicId } from "@/db/clinic-id";
import { backfillMissingDocumentPdfs } from "@/lib/documents/backfill-document-pdfs";
import {
  DEFAULT_ORPHAN_MIN_AGE_MS,
  reconcileOrphanAttachmentObjects,
  reconcileOrphanDocumentObjects,
} from "@/lib/documents/reconcile-document-objects";
import type {
  OpenClinicScope,
  OrphanReconciliationReport,
} from "@/lib/documents/reconcile-document-objects";
import type { ImmutableObjectStore, ObjectStoreJanitor } from "@/lib/storage/object-store";

export interface TextSink {
  write(text: string): void;
}

export interface DocumentsMaintenanceDependencies {
  /** Opens the scope of one clinic; every command reads and writes through it. */
  readonly openScope: OpenClinicScope;
  /** Every clinic, read with the owner's credentials (the app role sees none unscoped). */
  readonly listClinics: () => Promise<readonly ClinicId[]>;
  readonly documentStore: ImmutableObjectStore;
  readonly janitor: ObjectStoreJanitor;
  readonly attachmentJanitor: ObjectStoreJanitor;
  readonly stdout: TextSink;
  readonly stderr: TextSink;
}

export const DOCUMENTS_MAINTENANCE_USAGE = `Usage:
  documents-maintenance --help
      Prints this usage.
  documents-maintenance backfill-pdfs (--clinic <uuid> | --all-clinics) [--document-id <uuid>]...
      Archives a LEGACY_REGENERATED_PDF for every issued document of the clinic
      without a stored PDF (or only the given ones). Idempotent: a second run
      archives nothing. Only clinic nº 1 has documents issued before PDFs were stored.
  documents-maintenance reconcile-orphans (--clinic <uuid> | --all-clinics) [--apply] [--min-age-minutes <n>]
      Lists stored document objects (clinical_document_files) and attachment objects
      (attachments) that no row of their clinic references. Deletes them only with --apply.
      Objects younger than --min-age-minutes (default ${DEFAULT_ORPHAN_MIN_AGE_MS / 60_000}) are never reported.
  --all-clinics lists the clinics with the owner's credentials (MIGRATION_DATABASE_URL);
  objects of a clinic it does not list are never touched.
`;

const EXIT_OK = 0;
const EXIT_FAILURES = 1;
const EXIT_USAGE = 2;

const clinicChoiceSchema = z.union([
  z.object({ clinic: z.string().uuid(), allClinics: z.literal(false) }),
  z.object({ clinic: z.undefined(), allClinics: z.literal(true) }),
]);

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
        clinic: { type: "string" },
        "all-clinics": { type: "boolean", default: false },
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

type CommandValues = ReturnType<typeof parseCommandArgs>["values"];

/** The clinics a command runs for: the one given with --clinic, or every clinic with --all-clinics. */
async function chosenClinics(
  values: CommandValues,
  deps: DocumentsMaintenanceDependencies,
): Promise<readonly ClinicId[]> {
  const choice = parseOrUsage(clinicChoiceSchema, {
    clinic: values.clinic,
    allClinics: values["all-clinics"],
  });
  return choice.allClinics ? deps.listClinics() : [parseClinicId(choice.clinic)];
}

async function runBackfill(
  values: CommandValues,
  deps: DocumentsMaintenanceDependencies,
): Promise<number> {
  if (values.apply || values["min-age-minutes"] !== undefined) {
    throw new UsageError();
  }
  const { documentIds } = parseOrUsage(backfillArgsSchema, { documentIds: values["document-id"] });
  let failures = 0;
  for (const clinicId of await chosenClinics(values, deps)) {
    const result = await backfillMissingDocumentPdfs(
      deps.openScope(clinicId),
      deps.documentStore,
      documentIds === undefined ? {} : { documentIds },
    );
    deps.stdout.write(
      `Document PDF backfill (clinic ${clinicId}): ${result.backfilled.length} archived, ${result.failed.length} failed\n`,
    );
    for (const documentId of result.backfilled) {
      deps.stdout.write(`  archived documentId=${documentId}\n`);
    }
    for (const failure of result.failed) {
      deps.stderr.write(`  failed documentId=${failure.documentId} error=${failure.errorName}\n`);
    }
    failures += result.failed.length;
  }
  return failures > 0 ? EXIT_FAILURES : EXIT_OK;
}

function writeReconcileReport(
  label: string,
  bucketName: string,
  clinicCount: number,
  allClinics: boolean,
  report: OrphanReconciliationReport,
  stdout: TextSink,
): void {
  for (const orphan of report.orphans) {
    stdout.write(
      `  orphan key=${orphan.key} bytes=${orphan.byteSize} modified=${orphan.lastModified.toISOString()}\n`,
    );
  }
  stdout.write(
    `${label} (${bucketName}, ${clinicCount} clinic(s)): ` +
      `${report.scanned} scanned, ${report.orphans.length} orphan(s), ${report.deleted.length} deleted, ` +
      `${report.recentUnreferenced} too recent to judge\n`,
  );
  if (allClinics && report.outsideClinics > 0) {
    stdout.write(
      `Warning: ${report.outsideClinics} object(s) of unlisted clinics left untouched.\n`,
    );
  }
}

async function runReconcile(
  values: CommandValues,
  deps: DocumentsMaintenanceDependencies,
): Promise<number> {
  if (values["document-id"] !== undefined) {
    throw new UsageError();
  }
  const { apply, minAgeMinutes } = parseOrUsage(reconcileArgsSchema, {
    apply: values.apply,
    minAgeMinutes: values["min-age-minutes"],
  });
  const clinicIds = await chosenClinics(values, deps);
  const reconcileOptions = {
    apply,
    clinicIds,
    ...(minAgeMinutes === undefined ? {} : { minAgeMs: minAgeMinutes * 60_000 }),
  };
  const documentReport = await reconcileOrphanDocumentObjects(
    deps.janitor,
    reconcileOptions,
    deps.openScope,
  );
  writeReconcileReport(
    "Document object reconciliation",
    deps.janitor.bucketName,
    clinicIds.length,
    values["all-clinics"],
    documentReport,
    deps.stdout,
  );
  const attachmentReport = await reconcileOrphanAttachmentObjects(
    deps.attachmentJanitor,
    reconcileOptions,
    deps.openScope,
  );
  writeReconcileReport(
    "Attachment object reconciliation",
    deps.attachmentJanitor.bucketName,
    clinicIds.length,
    values["all-clinics"],
    attachmentReport,
    deps.stdout,
  );
  if (!apply) {
    deps.stdout.write("Dry run: nothing deleted. Re-run with --apply to delete.\n");
  }
  return EXIT_OK;
}

/**
 * Operator commands for the issued-document store, run from the production
 * image (`node /app/docker/documents-maintenance.cjs <command>`, with MIGRATION_DATABASE_URL
 * for --all-clinics) or with
 * `pnpm documents:<command>`. Prints only counts, opaque keys and technical
 * IDs (no PHI). Returns the process exit code.
 */
export async function runDocumentsMaintenance(
  argv: readonly string[],
  deps: DocumentsMaintenanceDependencies,
): Promise<number> {
  if (argv.length === 1 && argv[0] === "--help") {
    deps.stdout.write(DOCUMENTS_MAINTENANCE_USAGE);
    return EXIT_OK;
  }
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
