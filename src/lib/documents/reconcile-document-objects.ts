import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import type { AppDatabase } from "@/db";
import { clinicalDocumentFiles } from "@/db/schema";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import type { DbOrTx } from "@/lib/audit/audit-service";
import type { ObjectStoreJanitor, StoredObjectSummary } from "@/lib/storage/object-store";

const DOCUMENT_OBJECTS_PREFIX = "documents";

/**
 * Objects younger than this may belong to an issue whose transaction has not
 * committed yet (it writes the object first), so they are never reported.
 */
export const DEFAULT_ORPHAN_MIN_AGE_MS = 60 * 60 * 1000;

/** Key lookups per query, to stay far below PostgreSQL's bind-parameter limit. */
const KEY_BATCH_SIZE = 500;

export interface OrphanReconciliationOptions {
  /** Delete the orphans; without it the run only reports them. */
  readonly apply: boolean;
  readonly minAgeMs?: number;
  readonly now?: Date;
}

export interface OrphanReconciliationReport {
  readonly scanned: number;
  readonly orphans: readonly StoredObjectSummary[];
  /** Unreferenced objects skipped because they are younger than `minAgeMs`. */
  readonly recentUnreferenced: number;
  readonly deleted: readonly string[];
}

const documentIdFromKeySchema = z.string().uuid();

/** The `documentId` segment of `documents/<documentId>/<file>`, when it is one. */
function documentIdFromKey(key: string): string | null {
  const parsed = documentIdFromKeySchema.safeParse(key.split("/")[1]);
  return parsed.success ? parsed.data : null;
}

async function findReferencedKeys(
  dbOrTx: DbOrTx,
  bucketName: string,
  keys: readonly string[],
): Promise<Set<string>> {
  const referenced = new Set<string>();
  for (let start = 0; start < keys.length; start += KEY_BATCH_SIZE) {
    const rows = await dbOrTx
      .select({ storageKey: clinicalDocumentFiles.storageKey })
      .from(clinicalDocumentFiles)
      .where(
        and(
          eq(clinicalDocumentFiles.storageBucket, bucketName),
          inArray(clinicalDocumentFiles.storageKey, keys.slice(start, start + KEY_BATCH_SIZE)),
        ),
      );
    for (const row of rows) {
      referenced.add(row.storageKey);
    }
  }
  return referenced;
}

/**
 * Deletes one orphan with its `DOCUMENT_ORPHAN_OBJECT_DELETED` audit, after
 * checking again, in the same transaction, that no file row references it.
 * Returns false when a row appeared in the meantime.
 */
async function deleteOrphan(
  janitor: ObjectStoreJanitor,
  db: AppDatabase,
  orphan: StoredObjectSummary,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const stillReferenced = await findReferencedKeys(tx, janitor.bucketName, [orphan.key]);
    if (stillReferenced.size > 0) {
      return false;
    }
    await recordAuditEvent(tx, {
      actorId: null,
      actorRole: "SYSTEM",
      action: "DOCUMENT_ORPHAN_OBJECT_DELETED",
      resourceType: "clinical_documents",
      resourceId: documentIdFromKey(orphan.key),
      metadata: {
        storageBucket: janitor.bucketName,
        storageKey: orphan.key,
        byteSize: orphan.byteSize,
        lastModified: orphan.lastModified.toISOString(),
      },
    });
    await janitor.remove(orphan.key);
    return true;
  });
}

/**
 * Finds the document objects that no `clinical_document_files` row references
 * (left behind when an issue transaction failed after the write) and, only with
 * `apply`, deletes them. A referenced object is never touched, and recent
 * objects are left alone because their transaction may still commit.
 */
export async function reconcileOrphanDocumentObjects(
  janitor: ObjectStoreJanitor,
  options: OrphanReconciliationOptions,
  db: AppDatabase = getDb(),
): Promise<OrphanReconciliationReport> {
  const now = options.now ?? new Date();
  const cutoff = now.getTime() - (options.minAgeMs ?? DEFAULT_ORPHAN_MIN_AGE_MS);

  const objects = await janitor.list(DOCUMENT_OBJECTS_PREFIX);
  const referenced = await findReferencedKeys(
    db,
    janitor.bucketName,
    objects.map((object) => object.key),
  );
  const unreferenced = objects.filter((object) => !referenced.has(object.key));
  const orphans = unreferenced.filter((object) => object.lastModified.getTime() <= cutoff);

  const deleted: string[] = [];
  if (options.apply) {
    for (const orphan of orphans) {
      if (await deleteOrphan(janitor, db, orphan)) {
        deleted.push(orphan.key);
      }
    }
  }

  return {
    scanned: objects.length,
    orphans,
    recentUnreferenced: unreferenced.length - orphans.length,
    deleted,
  };
}
