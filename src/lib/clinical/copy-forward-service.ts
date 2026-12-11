import { and, desc, eq, ne, sql } from "drizzle-orm";
import { clinicalRecords, professionals, specialties, users } from "@/db/schema";
import type { ClinicalRecord } from "@/db/schema";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { assertAuthorized } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { chartAccessAuditMetadata, openPatientChart } from "./chart-access";
import type { PatientChart } from "./chart-access";
import { ClinicalRecordNotFoundError, ClinicalValidationError } from "./clinical-errors";
import { clinicalRecordIdParamSchema, specialtyPayloadSchema } from "./clinical-schemas";
import {
  copyForwardProvenanceSchema,
  copyForwardSectionsFor,
  extractCopyForwardSections,
} from "./copy-forward";
import type { CopyForwardProvenance, CopyForwardSource } from "./copy-forward";
import { encounterFormKey } from "./specialty-form-guard";

function actorRoleOf(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

/**
 * The source of copy-forward for a prontuário (spec 03, D7): the patient's last SIGNED medical
 * prontuário of the clinic, of the same specialty when there is one, else of any, excluding the
 * prontuário itself; a colleague's counts. `null` when the patient has none. Needs chart access
 * and audits `CLINICAL_RECORD_VIEWED` (`viewType: "copy-forward"`). Psychology sessions live in
 * their own table and are never a source; vital signs and USG findings are never returned.
 */
export async function getCopyForwardSource(
  scope: TenantScope,
  actor: AuthActor,
  rawRecordId: string,
  clientMeta?: RequestClientMetadata,
): Promise<CopyForwardSource | null> {
  assertAuthorized(actor, "clinical_records", "read");
  const recordId = clinicalRecordIdParamSchema.parse(rawRecordId);

  return scope.run(async (tx) => {
    const [current] = await tx
      .select({
        id: clinicalRecords.id,
        patientId: clinicalRecords.patientId,
        encounterId: clinicalRecords.encounterId,
        specialtyId: clinicalRecords.specialtyId,
      })
      .from(clinicalRecords)
      .where(eq(clinicalRecords.id, recordId))
      .limit(1);
    if (current === undefined) {
      throw new ClinicalRecordNotFoundError(recordId); // another clinic's included (RLS)
    }
    const chart = await openPatientChart(tx, actor, current.patientId);
    const formKey = await encounterFormKey(tx, current.encounterId);

    const [source] =
      formKey === null
        ? []
        : await tx
            .select({
              record: clinicalRecords,
              specialtyNamePt: specialties.namePt,
              professionalName: users.fullName,
            })
            .from(clinicalRecords)
            .innerJoin(specialties, eq(clinicalRecords.specialtyId, specialties.id))
            .innerJoin(professionals, eq(clinicalRecords.professionalId, professionals.id))
            .innerJoin(users, eq(professionals.userId, users.id))
            .where(
              and(
                eq(clinicalRecords.patientId, chart.patientId),
                eq(clinicalRecords.status, "SIGNED"),
                ne(clinicalRecords.id, current.id),
              ),
            )
            .orderBy(
              sql`(${clinicalRecords.specialtyId} = ${current.specialtyId}) DESC`,
              desc(clinicalRecords.signedAt),
            )
            .limit(1);

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: actorRoleOf(actor),
      action: "CLINICAL_RECORD_VIEWED",
      resourceType: "clinical_record",
      resourceId: source?.record.id ?? null,
      patientId: current.patientId,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        viewType: "copy-forward",
        targetRecordId: current.id,
        found: source !== undefined,
        ...chartAccessAuditMetadata(chart),
      },
    });

    if (source === undefined || formKey === null || source.record.signedAt === null) {
      return null;
    }
    const payload = specialtyPayloadSchema.safeParse(source.record.specialtyPayload);
    return {
      sourceRecordId: source.record.id,
      signedAt: source.record.signedAt.toISOString(),
      professionalName: source.professionalName,
      specialtyNamePt: source.specialtyNamePt,
      sections: extractCopyForwardSections(
        source.record,
        payload.success ? payload.data : null,
        formKey,
      ),
    };
  });
}

/**
 * Validates the copy-forward provenance a draft autosave writes and returns the value to store:
 * the source must be a SIGNED prontuário of the same patient (422; another clinic's is 404) and
 * every section one the encounter's form copies (422). Each newly copied section is audited once
 * with `CLINICAL_RECORD_COPY_FORWARDED` (identifiers and section keys only, never clinical text).
 * Reads the source through the open chart of the draft's patient (ticket 20).
 */
export async function prepareCopyForwardProvenance(
  tx: TenantTx,
  actor: AuthActor,
  chart: PatientChart,
  draft: ClinicalRecord,
  provenance: CopyForwardProvenance | null,
  clientMeta?: RequestClientMetadata,
): Promise<CopyForwardProvenance | null> {
  if (draft.patientId !== chart.patientId) {
    throw new ClinicalRecordNotFoundError(draft.id);
  }
  if (provenance === null) {
    return null;
  }
  const formKey = await encounterFormKey(tx, draft.encounterId);
  const allowed = formKey === null ? [] : copyForwardSectionsFor(formKey);
  if (provenance.sections.some((section) => !allowed.includes(section.key))) {
    throw new ClinicalValidationError(
      "Esta seção não pode ser copiada no formulário deste atendimento.",
    );
  }

  const [source] = await tx
    .select({
      id: clinicalRecords.id,
      patientId: clinicalRecords.patientId,
      status: clinicalRecords.status,
    })
    .from(clinicalRecords)
    .where(eq(clinicalRecords.id, provenance.sourceRecordId))
    .limit(1);
  if (source === undefined) {
    throw new ClinicalRecordNotFoundError(provenance.sourceRecordId);
  }
  if (source.patientId !== chart.patientId) {
    throw new ClinicalValidationError("O prontuário de origem é de outro paciente.");
  }
  if (source.status !== "SIGNED" || source.id === draft.id) {
    throw new ClinicalValidationError("O prontuário de origem ainda não foi assinado.");
  }

  const previous = copyForwardProvenanceSchema.safeParse(draft.copyForward);
  const alreadyRecorded = new Set(
    previous.success && previous.data.sourceRecordId === provenance.sourceRecordId
      ? previous.data.sections.map((section) => `${section.key}@${section.copiedAt}`)
      : [],
  );
  const newlyCopied = provenance.sections
    .filter((section) => !alreadyRecorded.has(`${section.key}@${section.copiedAt}`))
    .map((section) => section.key);
  if (newlyCopied.length > 0) {
    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: actorRoleOf(actor),
      action: "CLINICAL_RECORD_COPY_FORWARDED",
      resourceType: "clinical_record",
      resourceId: draft.id,
      patientId: draft.patientId,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: { sourceRecordId: provenance.sourceRecordId, sectionKeys: newlyCopied },
    });
  }
  return provenance;
}
