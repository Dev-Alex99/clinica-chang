import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { isClinicId, LEGACY_CLINIC_ID } from "@/db/clinic-id";
import type { ClinicId } from "@/db/clinic-id";
import { clinicalDocumentFiles } from "@/db/schema";
import { createTenantScope } from "@/db/tenant-scope";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import type { ObjectStoreJanitor, StoredObjectSummary } from "@/lib/storage/object-store";

/** Objects stored before multi-tenancy (all of clinic nº 1) and those stored since, per clinic. */
const LEGACY_DOCUMENT_OBJECTS_PREFIX = "documents";
const CLINIC_OBJECTS_PREFIX = "clinics";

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
  /**
   * Judge only the objects of these clinics; the objects of any other clinic are counted in
   * `outsideClinics` and never touched. Without it, every clinic a key names is judged.
   */
  readonly clinicIds?: readonly ClinicId[];
}

export interface OrphanReconciliationReport {
  readonly scanned: number;
  readonly orphans: readonly StoredObjectSummary[];
  /** Unreferenced objects skipped because they are younger than `minAgeMs`. */
  readonly recentUnreferenced: number;
  readonly deleted: readonly string[];
  /** Document objects left out because their clinic is not in `clinicIds`. */
  readonly outsideClinics: number;
}

/** Opens the scope of the clinic that owns a key; the CLI passes one on its own pool. */
export type OpenClinicScope = (clinicId: ClinicId) => TenantScope;

const documentIdSchema = z.string().uuid();

interface DocumentObject {
  readonly clinicId: ClinicId;
  readonly documentId: string | null;
  readonly summary: StoredObjectSummary;
}

/**
 * The clinic and document of a stored key: `documents/<documentId>/<file>` (before
 * multi-tenancy, clinic nº 1) or `clinics/<clinicId>/documents/<documentId>/<file>`.
 * Anything else is not a document object and is never touched.
 */
function parseDocumentObject(summary: StoredObjectSummary): DocumentObject | null {
  const segments = summary.key.split("/");
  const documentIdOf = (segment: string | undefined) => {
    const parsed = documentIdSchema.safeParse(segment);
    return parsed.success ? parsed.data : null;
  };
  if (segments[0] === LEGACY_DOCUMENT_OBJECTS_PREFIX) {
    return { clinicId: LEGACY_CLINIC_ID, documentId: documentIdOf(segments[1]), summary };
  }
  const clinicId = segments[1];
  if (segments[0] !== CLINIC_OBJECTS_PREFIX || clinicId === undefined || !isClinicId(clinicId)) {
    return null;
  }
  if (segments[2] !== LEGACY_DOCUMENT_OBJECTS_PREFIX) {
    return null;
  }
  return { clinicId, documentId: documentIdOf(segments[3]), summary };
}

async function findReferencedKeys(
  dbOrTx: TenantTx,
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
 * Deletes one orphan with its `DOCUMENT_ORPHAN_OBJECT_DELETED` audit (in the
 * owning clinic), after checking again, in the same transaction, that no file
 * row references it. Returns false when a row appeared in the meantime.
 */
async function deleteOrphan(
  janitor: ObjectStoreJanitor,
  scope: TenantScope,
  orphan: DocumentObject,
): Promise<boolean> {
  return scope.run(async (tx) => {
    const stillReferenced = await findReferencedKeys(tx, janitor.bucketName, [orphan.summary.key]);
    if (stillReferenced.size > 0) {
      return false;
    }
    await recordAuditEvent(tx, {
      actorId: null,
      actorRole: "SYSTEM",
      action: "DOCUMENT_ORPHAN_OBJECT_DELETED",
      resourceType: "clinical_documents",
      resourceId: orphan.documentId,
      metadata: {
        storageBucket: janitor.bucketName,
        storageKey: orphan.summary.key,
        byteSize: orphan.summary.byteSize,
        lastModified: orphan.summary.lastModified.toISOString(),
      },
    });
    await janitor.remove(orphan.summary.key);
    return true;
  });
}

function groupByClinic(objects: readonly DocumentObject[]): Map<ClinicId, DocumentObject[]> {
  const byClinic = new Map<ClinicId, DocumentObject[]>();
  for (const object of objects) {
    const group = byClinic.get(object.clinicId);
    if (group === undefined) {
      byClinic.set(object.clinicId, [object]);
    } else {
      group.push(object);
    }
  }
  return byClinic;
}

/**
 * Finds the document objects that no `clinical_document_files` row references
 * (left behind when an issue transaction failed after the write) and, only with
 * `apply`, deletes them. Each object is judged inside the scope of the clinic its
 * key names, so a row of one clinic never vouches for another clinic's object. A
 * referenced object is never touched, and recent objects are left alone because
 * their transaction may still commit.
 */
export async function reconcileOrphanDocumentObjects(
  janitor: ObjectStoreJanitor,
  options: OrphanReconciliationOptions,
  openScope: OpenClinicScope = (clinicId) => createTenantScope(clinicId),
): Promise<OrphanReconciliationReport> {
  const now = options.now ?? new Date();
  const cutoff = now.getTime() - (options.minAgeMs ?? DEFAULT_ORPHAN_MIN_AGE_MS);

  const listed = [
    ...(await janitor.list(LEGACY_DOCUMENT_OBJECTS_PREFIX)),
    ...(await janitor.list(CLINIC_OBJECTS_PREFIX)),
  ];
  const documentObjects = listed
    .map(parseDocumentObject)
    .filter((object): object is DocumentObject => object !== null);
  const selected = options.clinicIds === undefined ? null : new Set<ClinicId>(options.clinicIds);
  const objects = documentObjects.filter(
    (object) => selected === null || selected.has(object.clinicId),
  );

  const unreferenced: DocumentObject[] = [];
  for (const [clinicId, group] of groupByClinic(objects)) {
    const keys = group.map((object) => object.summary.key);
    const referenced = await openScope(clinicId).run((tx) =>
      findReferencedKeys(tx, janitor.bucketName, keys),
    );
    unreferenced.push(...group.filter((object) => !referenced.has(object.summary.key)));
  }
  const orphans = unreferenced
    .filter((object) => object.summary.lastModified.getTime() <= cutoff)
    .sort((left, right) => left.summary.key.localeCompare(right.summary.key));

  const deleted: string[] = [];
  if (options.apply) {
    for (const orphan of orphans) {
      if (await deleteOrphan(janitor, openScope(orphan.clinicId), orphan)) {
        deleted.push(orphan.summary.key);
      }
    }
  }

  return {
    scanned: objects.length,
    orphans: orphans.map((orphan) => orphan.summary),
    recentUnreferenced: unreferenced.length - orphans.length,
    deleted,
    outsideClinics: documentObjects.length - objects.length,
  };
}
