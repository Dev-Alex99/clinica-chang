import { z } from "zod";
import { ALLERGY_VERIFICATIONS } from "@/db/schema/enums";
import type { SafetyAllergyInput } from "@/lib/clinical/reported-allergy-safety";
import { apiFetch } from "./api-fetch";

const allergiesSchema = z.object({
  data: z.array(
    z.object({
      substance: z.string(),
      severity: z.string().nullish(),
      status: z.string(),
      verification: z.enum(ALLERGY_VERIFICATIONS),
    }),
  ),
  patientReported: z.array(z.object({ reportedText: z.string() })),
});

const medicationsSchema = z.object({
  data: z.array(z.object({ medicationName: z.string(), isActive: z.boolean() })),
});

export interface PatientSafetyContext {
  /** Recorded active allergies, then pending patient reports (`patientReported: true`). */
  readonly allergies: readonly SafetyAllergyInput[];
  readonly medications: readonly string[];
}

async function getJson(url: string): Promise<unknown> {
  const response = await apiFetch(url, { credentials: "same-origin", cache: "no-store" });
  if (!response.ok) {
    throw new Error("PATIENT_SAFETY_UNAVAILABLE");
  }
  return response.json();
}

/** Returns `null` when either list could not be verified; callers must not assume "none". */
export async function fetchPatientSafetyContext(
  patientId: string,
): Promise<PatientSafetyContext | null> {
  const base = `/api/v1/patients/${encodeURIComponent(patientId)}`;
  try {
    const [allergies, medications] = await Promise.all([
      getJson(`${base}/allergies`).then((body) => allergiesSchema.parse(body)),
      getJson(`${base}/medications`).then((body) => medicationsSchema.parse(body)),
    ]);
    return {
      allergies: [
        ...allergies.data
          .filter((item) => item.status === "ACTIVE" && item.substance.trim().length > 0)
          .map((item) => ({
            substance: item.substance,
            severity: item.severity ?? null,
            verification: item.verification,
          })),
        ...allergies.patientReported.map((report) => ({
          substance: report.reportedText,
          severity: null,
          patientReported: true,
        })),
      ],
      medications: medications.data
        .filter((item) => item.isActive && item.medicationName.trim().length > 0)
        .map((item) => item.medicationName),
    };
  } catch {
    return null;
  }
}

const SAFETY_CHANGED_EVENT = "cc:patient-safety-changed";

export function notifyPatientSafetyChanged(): void {
  window.dispatchEvent(new Event(SAFETY_CHANGED_EVENT));
}

export function subscribePatientSafetyChanged(listener: () => void): () => void {
  window.addEventListener(SAFETY_CHANGED_EVENT, listener);
  return () => {
    window.removeEventListener(SAFETY_CHANGED_EVENT, listener);
  };
}
