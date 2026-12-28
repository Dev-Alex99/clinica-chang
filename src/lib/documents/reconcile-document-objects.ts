import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import { isClinicId, LEGACY_CLINIC_ID } from "@/db/clinic-id";
import type { ClinicId } from "@/db/clinic-id";
import { attachments, clinicalDocumentFiles } from "@/db/schema";
import { ATTACHMENT_CATEGORIES } from "@/db/schema/enums";
import { createTenantScope } from "@/db/tenant-scope";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import type { AuditAction } from "@/lib/audit/audit-actions";
import type { AuditResourceType } from "@/lib/audit/audit-resource-types";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import type { ObjectStoreJanitor, StoredObjectSummary } from "@/lib/storage/object-store";

/** Objects stored before multi-tenancy (all of clinic nº 1) and those stored since, per clinic. */
const LEGACY_DOCUMENT_OBJECTS_PREFIX = "documents";
const CLINIC_OBJECTS_PREFIX = "clinics";
const ATTACHMENT_CATEGORY_DIRS: readonly string[] = ATTACHMENT_CATEGORIES.map((category) =>
  category.toLowerCase(),
);
const ATTACHMENT_CATEGORY_DIR_SET = new Set<string>(ATTACHMENT_CATEGORY_DIRS);

/**
 * Objects younger than this may belong to an issue or upload whose transaction has not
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
  /** Objects left out because their clinic is not in `clinicIds`. */
  readonly outsideClinics: number;
}

/** Opens the scope of the clinic that owns a key; the CLI passes one on its own pool. */
export type OpenClinicScope = (clinicId: ClinicId) => TenantScope;

const uuidSchema = z.string().uuid();

interface ScopedObject {
  readonly clinicId: ClinicId;
  readonly resourceId: string | null;
  readonly summary: StoredObjectSummary;
}

interface ReconciliationKind {
  readonly listPrefixes: readonly string[];
  readonly parseObject: (summary: StoredObjectSummary) => ScopedObject | null;
  readonly findReferencedKeys: (
    tx: TenantTx,
    bucketName: string,
    keys: readonly string[],
  ) => Promise<Set<string>>;
  readonly auditAction: AuditAction;
  readonly auditResourceType: AuditResourceType;
}

function parseUuidOrNull(segment: string | undefined): string | null {
  const parsed = uuidSchema.safeParse(segment);
  return parsed.success ? parsed.data : null;
}

/**
 * The clinic and document of a stored key: `documents/<documentId>/<file>` (before
 * multi-tenancy, clinic nº 1) or `clinics/<clinicId>/documents/<documentId>/<file>`.
 * Anything else is not a document object and is never touched.
 */
function parseDocumentObject(summary: StoredObjectSummary): ScopedObject | null {
  const segments = summary.key.split("/");
  if (segments[0] === LEGACY_DOCUMENT_OBJECTS_PREFIX) {
    return { clinicId: LEGACY_CLINIC_ID, resourceId: parseUuidOrNull(segments[1]), summary };
  }
  const clinicId = segments[1];
  if (segments[0] !== CLINIC_OBJECTS_PREFIX || clinicId === undefined || !isClinicId(clinicId)) {
    return null;
  }
  if (segments[2] !== LEGACY_DOCUMENT_OBJECTS_PREFIX) {
    return null;
  }
  return { clinicId, resourceId: parseUuidOrNull(segments[3]), summary };
}

/**
 * The clinic and attachment of a stored key: `<category>/<attachmentId>.<ext>` (legacy,
 * clinic nº 1) or `clinics/<clinicId>/<category>/<attachmentId>.<ext>`, including any
 * `*.partial` file left by a crash mid-write.
 */
function parseAttachmentObject(summary: StoredObjectSummary): ScopedObject | null {
  const segments = summary.key.split("/");
  const attachmentIdFromFile = (fileName: string | undefined) =>
    parseUuidOrNull(fileName?.split(".")[0]);

  if (
    segments.length === 2 &&
    segments[0] !== undefined &&
    ATTACHMENT_CATEGORY_DIR_SET.has(segments[0])
  ) {
    return {
      clinicId: LEGACY_CLINIC_ID,
      resourceId: attachmentIdFromFile(segments[1]),
      summary,
    };
  }
  const clinicId = segments[1];
  if (
    segments.length === 4 &&
    segments[0] === CLINIC_OBJECTS_PREFIX &&
    clinicId !== undefined &&
    isClinicId(clinicId) &&
    segments[2] !== undefined &&
    ATTACHMENT_CATEGORY_DIR_SET.has(segments[2])
  ) {
    return {
      clinicId,
      resourceId: attachmentIdFromFile(segments[3]),
      summary,
    };
  }
  return null;
}

async function findReferencedDocumentKeys(
  tx: TenantTx,
  bucketName: string,
  keys: readonly string[],
): Promise<Set<string>> {
  const referenced = new Set<string>();
  for (let start = 0; start < keys.length; start += KEY_BATCH_SIZE) {
    const rows = await tx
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

async function findReferencedAttachmentKeys(
  tx: TenantTx,
  bucketName: string,
  keys: readonly string[],
): Promise<Set<string>> {
  const referenced = new Set<string>();
  for (let start = 0; start < keys.length; start += KEY_BATCH_SIZE) {
    const rows = await tx
      .select({ storageKey: attachments.storageKey })
      .from(attachments)
      .where(
        and(
          eq(attachments.storageBucket, bucketName),
          inArray(attachments.storageKey, keys.slice(start, start + KEY_BATCH_SIZE)),
        ),
      );
    for (const row of rows) {
      referenced.add(row.storageKey);
    }
  }
  return referenced;
}

/**
 * Deletes one orphan with its audit entry (in the owning clinic), after checking again,
 * in the same transaction, that no row references it. Returns false when a row appeared
 * in the meantime.
 */
async function deleteOrphan(
  janitor: ObjectStoreJanitor,
  scope: TenantScope,
  orphan: ScopedObject,
  kind: ReconciliationKind,
): Promise<boolean> {
  return scope.run(async (tx) => {
    const stillReferenced = await kind.findReferencedKeys(tx, janitor.bucketName, [
      orphan.summary.key,
    ]);
    if (stillReferenced.size > 0) {
      return false;
    }
    await recordAuditEvent(tx, {
      actorId: null,
      actorRole: "SYSTEM",
      action: kind.auditAction,
      resourceType: kind.auditResourceType,
      resourceId: orphan.resourceId,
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

function groupByClinic(objects: readonly ScopedObject[]): Map<ClinicId, ScopedObject[]> {
  const byClinic = new Map<ClinicId, ScopedObject[]>();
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

async function reconcileOrphanObjects(
  janitor: ObjectStoreJanitor,
  options: OrphanReconciliationOptions,
  openScope: OpenClinicScope,
  kind: ReconciliationKind,
): Promise<OrphanReconciliationReport> {
  const now = options.now ?? new Date();
  const cutoff = now.getTime() - (options.minAgeMs ?? DEFAULT_ORPHAN_MIN_AGE_MS);

  const listed: StoredObjectSummary[] = [];
  for (const prefix of kind.listPrefixes) {
    listed.push(...(await janitor.list(prefix)));
  }

  const scopedObjects = listed
    .map(kind.parseObject)
    .filter((object): object is ScopedObject => object !== null);
  const selected = options.clinicIds === undefined ? null : new Set<ClinicId>(options.clinicIds);
  const objects = scopedObjects.filter(
    (object) => selected === null || selected.has(object.clinicId),
  );

  const unreferenced: ScopedObject[] = [];
  for (const [clinicId, group] of groupByClinic(objects)) {
    const keys = group.map((object) => object.summary.key);
    const referenced = await openScope(clinicId).run((tx) =>
      kind.findReferencedKeys(tx, janitor.bucketName, keys),
    );
    unreferenced.push(...group.filter((object) => !referenced.has(object.summary.key)));
  }
  const orphans = unreferenced
    .filter((object) => object.summary.lastModified.getTime() <= cutoff)
    .sort((left, right) => left.summary.key.localeCompare(right.summary.key));

  const deleted: string[] = [];
  if (options.apply) {
    for (const orphan of orphans) {
      if (await deleteOrphan(janitor, openScope(orphan.clinicId), orphan, kind)) {
        deleted.push(orphan.summary.key);
      }
    }
  }

  return {
    scanned: objects.length,
    orphans: orphans.map((orphan) => orphan.summary),
    recentUnreferenced: unreferenced.length - orphans.length,
    deleted,
    outsideClinics: scopedObjects.length - objects.length,
  };
}

const DOCUMENT_RECONCILIATION: ReconciliationKind = {
  listPrefixes: [LEGACY_DOCUMENT_OBJECTS_PREFIX, CLINIC_OBJECTS_PREFIX],
  parseObject: parseDocumentObject,
  findReferencedKeys: findReferencedDocumentKeys,
  auditAction: "DOCUMENT_ORPHAN_OBJECT_DELETED",
  auditResourceType: "clinical_documents",
};

const ATTACHMENT_RECONCILIATION: ReconciliationKind = {
  listPrefixes: [...ATTACHMENT_CATEGORY_DIRS, CLINIC_OBJECTS_PREFIX],
  parseObject: parseAttachmentObject,
  findReferencedKeys: findReferencedAttachmentKeys,
  auditAction: "ATTACHMENT_ORPHAN_OBJECT_DELETED",
  auditResourceType: "attachments",
};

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
  return reconcileOrphanObjects(janitor, options, openScope, DOCUMENT_RECONCILIATION);
}

/**
 * Finds the attachment objects (including `*.partial` files left by a crash) that
 * no `attachments` row references and, only with `apply`, deletes them with a
 * `ATTACHMENT_ORPHAN_OBJECT_DELETED` audit in their owning clinic.
 */
export async function reconcileOrphanAttachmentObjects(
  janitor: ObjectStoreJanitor,
  options: OrphanReconciliationOptions,
  openScope: OpenClinicScope = (clinicId) => createTenantScope(clinicId),
): Promise<OrphanReconciliationReport> {
  return reconcileOrphanObjects(janitor, options, openScope, ATTACHMENT_RECONCILIATION);
}
