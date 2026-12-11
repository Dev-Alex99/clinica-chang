import { createHash } from "node:crypto";
import type { SpecialtyPayload } from "./clinical-schemas";

/**
 * Recursively produces a deterministic JSON representation with sorted object keys
 * so SHA-256 content hashes are invariant to property insertion order.
 */
function canonicalizeValue(value: unknown): unknown {
  if (value === null || typeof value !== "object") {
    return value;
  }

  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(item));
  }

  const entries = Object.entries(value).sort(([keyA], [keyB]) => keyA.localeCompare(keyB));
  const normalized: Record<string, unknown> = {};
  for (const [key, entry] of entries) {
    if (entry !== undefined) {
      normalized[key] = canonicalizeValue(entry);
    }
  }
  return normalized;
}

function computeSha256Hex(payload: unknown): string {
  const canonicalJson = JSON.stringify(canonicalizeValue(payload));
  return createHash("sha256").update(canonicalJson, "utf8").digest("hex");
}

/**
 * Computes the deterministic SHA-256 content hash for a clinical record prior to signing.
 * The copy-forward provenance is covered when present (review N8); a record without it (`null`
 * or absent) hashes as it did before migration 0044, so earlier signatures still verify.
 */
export function computeClinicalRecordContentHash(record: {
  readonly id: string;
  readonly encounterId: string;
  readonly patientId: string;
  readonly professionalId: string;
  readonly specialtyId: string;
  readonly subjective: string | null;
  readonly objective: string | null;
  readonly assessment: string | null;
  readonly plan: string | null;
  readonly vitalSigns: Record<string, unknown> | null;
  readonly primaryCid10Code: string | null;
  readonly secondaryCid10Codes: readonly string[];
  readonly ciap2Codes: readonly string[];
  readonly schemaVersion: string;
  readonly specialtyPayload: SpecialtyPayload;
  readonly copyForward?: Record<string, unknown> | null;
}): string {
  return computeSha256Hex({
    id: record.id,
    encounterId: record.encounterId,
    patientId: record.patientId,
    professionalId: record.professionalId,
    specialtyId: record.specialtyId,
    subjective: record.subjective,
    objective: record.objective,
    assessment: record.assessment,
    plan: record.plan,
    vitalSigns: record.vitalSigns,
    primaryCid10Code: record.primaryCid10Code,
    secondaryCid10Codes: record.secondaryCid10Codes,
    ciap2Codes: record.ciap2Codes,
    schemaVersion: record.schemaVersion,
    specialtyPayload: record.specialtyPayload,
    copyForward: record.copyForward ?? undefined,
  });
}

export function computeAddendumContentHash(addendum: {
  readonly clinicalRecordId: string;
  readonly authorProfessionalId: string;
  readonly reason: string;
  readonly content: string;
}): string {
  return computeSha256Hex({
    clinicalRecordId: addendum.clinicalRecordId,
    authorProfessionalId: addendum.authorProfessionalId,
    reason: addendum.reason,
    content: addendum.content,
  });
}
