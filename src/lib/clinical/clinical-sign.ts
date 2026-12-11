import { eq } from "drizzle-orm";
import { lockEncounter } from "@/db/row-locks";
import { clinicalRecords } from "@/db/schema";
import type { ClinicalRecord } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { assertAuthorized } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { lockEncounterTriage } from "@/lib/triage/triage-read";
import type { PatientChart } from "./chart-access";
import { computeClinicalRecordContentHash } from "./clinical-content-hash";
import {
  ClinicalRecordImmutableError,
  ClinicalRecordNotFoundError,
  ClinicalRecordStaleError,
} from "./clinical-errors";
import { recordConsultationObservations } from "./consultation-observations-service";
import {
  assertPayloadMatchesEncounterForm,
  parsePersistedHistoryBase,
  parsePersistedSpecialtyPayload,
} from "./specialty-form-guard";
import { assertSpecialtyPayloadSignable } from "./specialty-sign-rules";

export interface SignClinicalRecordOptions {
  readonly clientMeta?: RequestClientMetadata | undefined;
  /** Optimistic lock: the draft's `updatedAt` the doctor reviewed; a later edit refuses with 409. */
  readonly expectedUpdatedAt?: string | undefined;
  /** Recorded in the audit metadata, e.g. `ONE_CLICK_CLOSE` (spec 03, D10). */
  readonly via?: string | undefined;
}

/**
 * Signs and locks a `DRAFT` medical prontuário inside the caller's transaction: content hash,
 * the observations the record projects (spec 03, D2; spec 04, D5) and the `CLINICAL_RECORD_SIGNED`
 * audit.
 * Signs through the open chart of the record's patient (ticket 20): a record of another patient
 * is not found.
 */
export async function signClinicalRecordInTx(
  tx: TenantTx,
  actor: AuthActor,
  chart: PatientChart,
  recordId: string,
  options: SignClinicalRecordOptions = {},
): Promise<ClinicalRecord> {
  assertAuthorized(actor, "clinical_records", "sign");

  // Lock order (src/db/row-locks.ts): the encounter (2), then the record (3), then its triage (4).
  const [located] = await tx
    .select({ encounterId: clinicalRecords.encounterId })
    .from(clinicalRecords)
    .where(eq(clinicalRecords.id, recordId))
    .limit(1);
  const encounter = located === undefined ? null : await lockEncounter(tx, located.encounterId);
  if (encounter === null) {
    throw new ClinicalRecordNotFoundError(recordId);
  }

  const [existing] = await tx
    .select()
    .from(clinicalRecords)
    .where(eq(clinicalRecords.id, recordId))
    .for("update")
    .limit(1);

  if (existing === undefined || existing.patientId !== chart.patientId) {
    throw new ClinicalRecordNotFoundError(recordId);
  }

  if (existing.status === "SIGNED") {
    throw new ClinicalRecordImmutableError(recordId);
  }

  assertAuthorized(actor, "clinical_records", "sign", {
    recordOwnerProfessionalId: existing.professionalId,
    recordStatus: existing.status,
  });

  if (
    options.expectedUpdatedAt !== undefined &&
    Date.parse(options.expectedUpdatedAt) !== existing.updatedAt.getTime()
  ) {
    throw new ClinicalRecordStaleError(recordId);
  }

  const validatedPayload = parsePersistedSpecialtyPayload(existing.specialtyPayload);
  await assertPayloadMatchesEncounterForm(
    tx,
    existing.encounterId,
    validatedPayload,
    existing.vitalSigns,
  );
  assertSpecialtyPayloadSignable(validatedPayload);
  const contentHash = computeClinicalRecordContentHash({
    id: existing.id,
    encounterId: existing.encounterId,
    patientId: existing.patientId,
    professionalId: existing.professionalId,
    specialtyId: existing.specialtyId,
    subjective: existing.subjective,
    objective: existing.objective,
    assessment: existing.assessment,
    plan: existing.plan,
    vitalSigns: existing.vitalSigns,
    primaryCid10Code: existing.primaryCid10Code,
    secondaryCid10Codes: existing.secondaryCid10Codes,
    ciap2Codes: existing.ciap2Codes,
    schemaVersion: existing.schemaVersion,
    specialtyPayload: validatedPayload,
    copyForward: existing.copyForward,
  });

  const signedAt = new Date();

  const [signed] = await tx
    .update(clinicalRecords)
    .set({ status: "SIGNED", signedAt, contentHash, updatedAt: signedAt })
    .where(eq(clinicalRecords.id, recordId))
    .returning();
  if (signed === undefined) {
    throw new ClinicalRecordNotFoundError(recordId);
  }
  // Review I4: the triage the record may have brought values in from freezes with the signature,
  // so no later triage edit can supersede what was signed (the start of the consultation may not
  // have happened yet). Under the encounter's lock no triage save runs concurrently.
  await lockEncounterTriage(tx, encounter, signedAt);
  // The snapshot and the payload stay what content_hash covers; the observations are their coded
  // copy (spec 03, D2; spec 04, D5).
  const projected = await recordConsultationObservations(
    tx,
    chart,
    {
      ...existing,
      specialtyPayload: validatedPayload,
      historyBase: parsePersistedHistoryBase(existing.historyBase),
    },
    actor.userId,
    signedAt,
  );

  await recordAuditEvent(tx, {
    actorId: actor.userId,
    actorRole: actor.activeRole ?? actor.roles[0] ?? "UNKNOWN",
    action: "CLINICAL_RECORD_SIGNED",
    resourceType: "clinical_record",
    resourceId: existing.id,
    patientId: existing.patientId,
    ipAddress: options.clientMeta?.ipAddress ?? null,
    userAgent: options.clientMeta?.userAgent ?? null,
    metadata: {
      contentHash,
      schemaVersion: existing.schemaVersion,
      vitalSignMeasurements: projected.vitalSigns,
      observations: projected.observations,
      ...(options.via !== undefined ? { via: options.via } : {}),
    },
  });

  return signed;
}
