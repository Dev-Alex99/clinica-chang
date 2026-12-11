import { eq } from "drizzle-orm";
import { clinicalRecords } from "@/db/schema";
import type { TenantScope } from "@/db/tenant-scope";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { assertAuthorized } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { ClinicalValidationError } from "./clinical-errors";
import { clinicalRecordIdParamSchema } from "./clinical-schemas";
import { openPatientChart } from "./chart-access";
import { ClinicalRecordImmutableError, ClinicalRecordNotFoundError } from "./clinical-errors";
import { hydrateClinicalRecords } from "./clinical-record-reads";
import type { ClinicalRecordDetail } from "./clinical-record-reads";
import { encounterFormKey, parsePersistedSpecialtyPayload } from "./specialty-form-guard";
import { createDefaultSpecialtyPayload, schemaVersionKeyFor } from "./specialty-form-key";
import { convertedFormTextPtBr } from "./specialty-payload-text";
import { isVersionedPayload } from "./versioned-payload";

const PAYLOAD_IDENTITY_FIELDS = new Set(["specialty", "schemaVersion"]);

/** `objective` accepts at most this many characters (`createClinicalRecordSchema`). */
const MAX_OBJECTIVE_LENGTH = 20_000;

export interface ClinicalRecordFormConversion {
  readonly record: ClinicalRecordDetail;
  /** The block appended to the Objetivo, so the client can append it to unsaved text too. */
  readonly preservedText: string | null;
}

/** Appends `block` on its own line, as the workspace appends lines to the Objetivo. */
function appendToObjective(objective: string | null, block: string): string {
  const current = objective ?? "";
  if (current.trim().length === 0) {
    return block;
  }
  return current.endsWith("\n") ? `${current}${block}` : `${current}\n${block}`;
}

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
 * empty payload of the encounter's form. The SOAP text and codes are kept, and the filled
 * fields of the old form are appended to the Objetivo as pt-BR text marked as converted, so
 * they are signed with the rest instead of being lost.
 *
 * Only on the doctor's explicit request: the discarded form and the names of its filled fields
 * are recorded in `CLINICAL_RECORD_FORM_CONVERTED`, never their clinical content.
 */
export async function convertClinicalRecordForm(
  scope: TenantScope,
  actor: AuthActor,
  rawId: string,
  clientMeta?: RequestClientMetadata,
): Promise<ClinicalRecordFormConversion> {
  assertAuthorized(actor, "clinical_records", "update");
  const recordId = clinicalRecordIdParamSchema.parse(rawId);

  return scope.run(async (tx) => {
    const [existing] = await tx
      .select()
      .from(clinicalRecords)
      .where(eq(clinicalRecords.id, recordId))
      .for("update")
      .limit(1);
    if (existing === undefined) {
      throw new ClinicalRecordNotFoundError(recordId);
    }
    const chart = await openPatientChart(tx, actor, existing.patientId);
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

    const parsedPrevious = parsePersistedSpecialtyPayload(previousPayload);
    // A form-engine payload keeps its fields under `values`.
    const discardedFields = Object.entries(
      isVersionedPayload(parsedPrevious) ? parsedPrevious.values : previousPayload,
    )
      .filter(([key, value]) => !PAYLOAD_IDENTITY_FIELDS.has(key) && isFilled(value))
      .map(([key]) => key)
      .sort();
    const nextPayload = createDefaultSpecialtyPayload(toForm);
    const convertedAt = new Date();
    const preservedText = convertedFormTextPtBr(parsedPrevious, convertedAt);
    const objective =
      preservedText === null
        ? existing.objective
        : appendToObjective(existing.objective, preservedText);
    if (objective !== null && objective.length > MAX_OBJECTIVE_LENGTH) {
      throw new ClinicalValidationError(
        "Os dados do formulário anterior não cabem no campo Objetivo. Resuma o Objetivo e tente converter novamente.",
      );
    }

    await tx
      .update(clinicalRecords)
      .set({
        specialtyPayload: nextPayload,
        schemaVersion: schemaVersionKeyFor(nextPayload),
        // The new form starts empty, not prefilled: nothing it holds was prefilled (review I4).
        historyBase: null,
        objective,
        updatedAt: convertedAt,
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
      metadata: {
        fromForm,
        toForm,
        discardedFields,
        ...(preservedText !== null ? { preservedIn: "objective" } : {}),
      },
    });

    const [hydrated] = await hydrateClinicalRecords(tx, chart, eq(clinicalRecords.id, recordId), {
      limit: 1,
    });
    if (hydrated === undefined) {
      throw new ClinicalRecordNotFoundError(recordId);
    }
    return { record: hydrated, preservedText };
  });
}
