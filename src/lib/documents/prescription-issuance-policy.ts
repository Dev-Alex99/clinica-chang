import { z } from "zod";
import type {
  PrescriptionSafetyAlert,
  SafetyAlertKind,
  SafetyAlertSeverity,
} from "@/lib/clinical/prescription-safety";
import { evaluatePrescriptionSafetyWithReports } from "@/lib/clinical/reported-allergy-safety";
import type { SafetyAllergyInput } from "@/lib/clinical/reported-allergy-safety";

/**
 * Prescription issuance policy: the single seam every prescription passes through before
 * it is persisted. Pure and database-free (the server loads the patient's facts and maps
 * the decision to HTTP), so it can be exercised as a table of cases.
 */

const SAFETY_ALERT_KINDS = [
  "ALLERGY_DIRECT",
  "ALLERGY_CROSS_REACTIVITY",
  "DRUG_INTERACTION",
  "DUPLICATE_THERAPY",
] as const satisfies readonly SafetyAlertKind[];

const SAFETY_ALERT_SEVERITIES = ["CRITICAL", "WARNING"] as const satisfies readonly SafetyAlertSeverity[];

const alertIdSchema = z.string().trim().min(1).max(2000);

/** The doctor's acknowledgement of the CRITICAL alerts the server reported. */
export const prescriptionSafetyOverrideSchema = z.object({
  acknowledgedAlertIds: z.array(alertIdSchema).min(1).max(200),
  justification: z
    .string()
    .trim()
    .min(10, "A justificativa clínica deve ter pelo menos 10 caracteres.")
    .max(500, "A justificativa clínica deve ter no máximo 500 caracteres."),
});

export type PrescriptionSafetyOverride = z.infer<typeof prescriptionSafetyOverrideSchema>;

/** Stored in the prescription payload; never printed. */
export const prescriptionSafetyReviewSchema = z.object({
  alerts: z
    .array(
      z.object({
        id: alertIdSchema,
        kind: z.enum(SAFETY_ALERT_KINDS),
        severity: z.enum(SAFETY_ALERT_SEVERITIES),
      }),
    )
    .max(500),
  override: prescriptionSafetyOverrideSchema.optional(),
});

export type PrescriptionSafetyReview = z.infer<typeof prescriptionSafetyReviewSchema>;

export const PRESCRIPTION_SAFETY_ACK_REQUIRED_MESSAGE =
  "Há alertas críticos de segurança nesta receita. Revise e justifique para emitir.";

/** 422: unacknowledged CRITICAL alerts; carries the alerts as evaluated now. */
export class PrescriptionSafetyAckRequiredError extends Error {
  public readonly statusCode = 422 as const;
  public readonly code = "PRESCRIPTION_SAFETY_ACK_REQUIRED" as const;
  public readonly userMessagePtBr = PRESCRIPTION_SAFETY_ACK_REQUIRED_MESSAGE;
  public readonly alerts: readonly PrescriptionSafetyAlert[];

  constructor(alerts: readonly PrescriptionSafetyAlert[]) {
    super("Prescription has unacknowledged CRITICAL safety alerts");
    this.name = "PrescriptionSafetyAckRequiredError";
    this.alerts = alerts;
  }
}

export interface PrescriptionIssuanceRequest {
  /** Medication names exactly as they will be printed. */
  readonly medications: readonly string[];
  readonly safetyOverride?: PrescriptionSafetyOverride | undefined;
}

/** The patient's clinical facts as loaded by the server at issuance time. */
export interface PatientSafetyFacts {
  /** Recorded active allergies plus pending patient reports (`patientReported`, unknown severity). */
  readonly activeAllergies: readonly SafetyAllergyInput[];
  readonly activeMedications: readonly string[];
}

export interface OverriddenAlert {
  readonly id: string;
  readonly kind: SafetyAlertKind;
}

export type PrescriptionIssuanceDecision =
  | {
      readonly outcome: "ISSUE";
      readonly safetyReview: PrescriptionSafetyReview;
      /** The CRITICAL alerts issued over; empty when nothing was overridden. */
      readonly overriddenAlerts: readonly OverriddenAlert[];
    }
  | {
      readonly outcome: "SAFETY_ACK_REQUIRED";
      readonly alerts: readonly PrescriptionSafetyAlert[];
    };

/**
 * CRITICAL alerts (allergy, cross-reactivity or interaction) block issuance unless the
 * override acknowledges every one of them by id. WARNING alerts are recorded, never block.
 */
export function decidePrescriptionIssuance(
  request: PrescriptionIssuanceRequest,
  facts: PatientSafetyFacts,
): PrescriptionIssuanceDecision {
  const alerts = evaluatePrescriptionSafetyWithReports({
    prescribedMedications: request.medications,
    activeAllergies: facts.activeAllergies,
    activeMedications: facts.activeMedications,
  });
  const criticalAlerts = alerts.filter((alert) => alert.severity === "CRITICAL");
  const acknowledgedIds = new Set(request.safetyOverride?.acknowledgedAlertIds ?? []);

  if (criticalAlerts.some((alert) => !acknowledgedIds.has(alert.id))) {
    return { outcome: "SAFETY_ACK_REQUIRED", alerts };
  }

  const reviewedAlerts = alerts.map(({ id, kind, severity }) => ({ id, kind, severity }));
  if (criticalAlerts.length === 0 || request.safetyOverride === undefined) {
    return { outcome: "ISSUE", safetyReview: { alerts: reviewedAlerts }, overriddenAlerts: [] };
  }

  return {
    outcome: "ISSUE",
    safetyReview: {
      alerts: reviewedAlerts,
      override: {
        acknowledgedAlertIds: criticalAlerts.map((alert) => alert.id),
        justification: request.safetyOverride.justification,
      },
    },
    overriddenAlerts: criticalAlerts.map(({ id, kind }) => ({ id, kind })),
  };
}
