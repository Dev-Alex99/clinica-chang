import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import type { AppDatabase } from "@/db";
import { clinicalRecords } from "@/db/schema";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { assertAuthorized } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { ClinicalValidationError } from "./clinical-errors";
import { clinicalRecordIdParamSchema } from "./clinical-schemas";
import {
  ClinicalRecordImmutableError,
  ClinicalRecordNotFoundError,
  hydrateClinicalRecords,
} from "./clinical-service";
import type { ClinicalRecordDetail } from "./clinical-service";
import { encounterFormKey } from "./specialty-form-guard";
import { createDefaultSpecialtyPayload, schemaVersionKeyFor } from "./specialty-form-key";

const PAYLOAD_IDENTITY_FIELDS = new Set(["specialty", "schemaVersion"]);

function isFilled(value: unknown): boolean {
  if (value === null || value === undefined) return false;
  if (typeof value === "string") return value.trim().length > 0;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "object") return Object.keys(value).length > 0;
  return true;
}

/**
 * Replaces the structured form of a `DRAFT` prontuário whose payload does not match its
 * encounter's clinical form (drafts saved before the form came from configuration) with an
 * empty payload of the encounter's form. The SOAP text and codes are kept.
 *
 * Only on the doctor's explicit request: the discarded form and the names of its filled fields
 * are recorded in `CLINICAL_RECORD_FORM_CONVERTED`, never their clinical content.
 */
export async function convertClinicalRecordForm(
  actor: AuthActor,
  rawId: string,
  clientMeta?: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<ClinicalRecordDetail> {
  assertAuthorized(actor, "clinical_records", "update");
  const recordId = clinicalRecordIdParamSchema.parse(rawId);

  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(clinicalRecords)
      .where(eq(clinicalRecords.id, recordId))
      .for("update")
      .limit(1);
    if (existing === undefined) {
      throw new ClinicalRecordNotFoundError(recordId);
    }
    if (existing.status === "SIGNED") {
      throw new ClinicalRecordImmutableError(recordId);
    }
    assertAuthorized(actor, "clinical_records", "update", {
      recordOwnerProfessionalId: existing.professionalId,
      recordStatus: existing.status,
    });

    const toForm = await encounterFormKey(tx, existing.encounterId);
    if (toForm === null) {
      throw new ClinicalValidationError(
        "A especialidade do atendimento não tem um formulário clínico médico configurado.",
      );
    }
    const previousPayload = existing.specialtyPayload;
    const fromForm =
      typeof previousPayload.specialty === "string" ? previousPayload.specialty : null;
    if (fromForm === toForm) {
      throw new ClinicalValidationError(
        "O prontuário já usa o formulário clínico da especialidade do atendimento.",
      );
    }

    const discardedFields = Object.entries(previousPayload)
      .filter(([key, value]) => !PAYLOAD_IDENTITY_FIELDS.has(key) && isFilled(value))
      .map(([key]) => key)
      .sort();
    const nextPayload = createDefaultSpecialtyPayload(toForm);

    await tx
      .update(clinicalRecords)
      .set({
        specialtyPayload: nextPayload,
        schemaVersion: schemaVersionKeyFor(nextPayload),
        updatedAt: new Date(),
      })
      .where(eq(clinicalRecords.id, recordId));

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: actor.activeRole ?? actor.roles[0] ?? "UNKNOWN",
      action: "CLINICAL_RECORD_FORM_CONVERTED",
      resourceType: "clinical_record",
      resourceId: existing.id,
      patientId: existing.patientId,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: { fromForm, toForm, discardedFields },
    });

    const [hydrated] = await hydrateClinicalRecords(tx, eq(clinicalRecords.id, recordId), {
      limit: 1,
    });
    if (hydrated === undefined) {
      throw new ClinicalRecordNotFoundError(recordId);
    }
    return hydrated;
  });
}
