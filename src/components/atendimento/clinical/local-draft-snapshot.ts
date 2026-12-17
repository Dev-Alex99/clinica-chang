import { z } from "zod";
import { specialtyPayloadSchema } from "@/lib/clinical/clinical-schemas";
import { copyForwardProvenanceSchema } from "@/lib/clinical/copy-forward";
import { vitalsFromSnapshot } from "./soap-draft";
import type { SoapDraft } from "./soap-draft";

/** A {@link serializeDraft} result read back from this browser's local copy (ticket fiabilidad/01). */
const localSnapshotSchema = z.object({
  subjective: z.string(),
  objective: z.string(),
  assessment: z.string(),
  plan: z.string(),
  primaryCid10Code: z.string().nullable(),
  secondaryCid10Codes: z.array(z.string()),
  ciap2Codes: z.array(z.string()),
  vitalSigns: z.record(z.unknown()),
  specialtyPayload: specialtyPayloadSchema,
  copyForward: copyForwardProvenanceSchema.nullable(),
});

/** The draft of a local copy, or `null` when it is not one this version of the screen wrote. */
export function draftFromLocalSnapshot(snapshot: string): SoapDraft | null {
  let json: unknown;
  try {
    json = JSON.parse(snapshot);
  } catch {
    return null;
  }
  const parsed = localSnapshotSchema.safeParse(json);
  if (!parsed.success) {
    return null;
  }
  // Same key order as `draftFromRecord`, so the restored draft serializes as it was saved.
  const { data } = parsed;
  return {
    subjective: data.subjective,
    objective: data.objective,
    assessment: data.assessment,
    plan: data.plan,
    primaryCid10Code: data.primaryCid10Code,
    secondaryCid10Codes: data.secondaryCid10Codes,
    ciap2Codes: data.ciap2Codes,
    vitalSigns: vitalsFromSnapshot(data.vitalSigns),
    specialtyPayload: data.specialtyPayload,
    copyForward: data.copyForward,
  };
}
