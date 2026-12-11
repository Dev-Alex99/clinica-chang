"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { APPOINTMENT_TYPES, BIOLOGICAL_SEXES, EXAM_ORDER_STATUSES } from "@/db/schema/enums";
import { visitTriageSchema } from "@/components/shared/triage/triage-api";
import { apiFetch } from "@/lib/client/api-fetch";
import { VITAL_SIGN_CODES, VITAL_SIGN_SOURCES } from "@/lib/clinical/vital-sign-codes";

/** `GET /api/v1/patients/:id/summary` (spec 03, D4), as the workspace header reads it. */
export const patientSummaryResponseSchema = z.object({
  data: z.object({
    patient: z.object({
      id: z.string(),
      displayName: z.string(),
      ageLabel: z.string(),
      birthDate: z.string(),
      biologicalSex: z.enum(BIOLOGICAL_SEXES),
    }),
    visit: z
      .object({
        appointmentType: z.enum(APPOINTMENT_TYPES),
        receptionNote: z.string().nullable(),
        triage: visitTriageSchema,
      })
      .nullable(),
    medical: z
      .object({
        lastVisit: z
          .object({
            date: z.string(),
            specialtyName: z.string(),
            professionalName: z.string(),
            primaryCid10: z.object({ code: z.string(), description: z.string() }).nullable(),
          })
          .nullable(),
        lastVitals: z.array(
          z.object({
            code: z.enum(VITAL_SIGN_CODES),
            value: z.number(),
            unit: z.string(),
            measuredAt: z.string(),
            source: z.enum(VITAL_SIGN_SOURCES),
          }),
        ),
        activeProblems: z.array(
          z.object({
            id: z.string(),
            codeSystem: z.enum(["CID10", "CIAP2"]).nullable(),
            code: z.string().nullable(),
            description: z.string(),
            onsetDate: z.string().nullable(),
            notes: z.string().nullable(),
          }),
        ),
        currentMedications: z.array(
          z.object({
            id: z.string(),
            name: z.string(),
            dosage: z.string().nullable(),
            frequency: z.string().nullable(),
            stopsOn: z.string().nullable(),
          }),
        ),
        pendingResults: z.object({
          awaitingResult: z.number().int(),
          awaitingReview: z.number().int(),
          recent: z.array(
            z.object({
              examOrderId: z.string(),
              examName: z.string(),
              status: z.enum(EXAM_ORDER_STATUSES),
              resultDate: z.string().nullable(),
              abnormalValues: z.boolean(),
              criticalValues: z.boolean(),
            }),
          ),
        }),
      })
      .nullable(),
    psychology: z.object({ lastOwnSessionDate: z.string().nullable() }).nullable(),
  }),
});

export type PatientSummaryDto = z.infer<typeof patientSummaryResponseSchema>["data"];
export type PatientSummaryMedicalDto = NonNullable<PatientSummaryDto["medical"]>;

/** What a strip fed by the patient summary knows about its list. */
export type SummaryListStatus = "loading" | "error" | "loaded";

export type PatientSummaryState =
  | { readonly kind: "loading" }
  | { readonly kind: "error" }
  | { readonly kind: "loaded"; readonly summary: PatientSummaryDto };

export interface UsePatientSummary {
  readonly state: PatientSummaryState;
  /** Fetches the summary again (after a change to a problem or a medication, or a signature). */
  readonly reload: () => Promise<void>;
}

/**
 * Loads the patient summary in one request, again whenever `refreshKey` changes. A reload keeps the
 * previous summary on screen until the new one arrives; a failed reload shows the error state.
 */
export function usePatientSummary(
  patientId: string,
  encounterId: string,
  refreshKey: string,
): UsePatientSummary {
  const [state, setState] = useState<PatientSummaryState>({ kind: "loading" });
  const latestRequest = useRef(0);

  const reload = useCallback(async (): Promise<void> => {
    const request = latestRequest.current + 1;
    latestRequest.current = request;
    let next: PatientSummaryState;
    try {
      const response = await apiFetch(
        `/api/v1/patients/${encodeURIComponent(patientId)}/summary?encounterId=${encodeURIComponent(encounterId)}`,
        { method: "GET", credentials: "same-origin", cache: "no-store" },
      );
      const parsed = patientSummaryResponseSchema.safeParse(
        await response.json().catch(() => null),
      );
      next =
        response.ok && parsed.success
          ? { kind: "loaded", summary: parsed.data.data }
          : { kind: "error" };
    } catch {
      next = { kind: "error" };
    }
    if (latestRequest.current === request) {
      setState(next);
    }
  }, [patientId, encounterId]);

  useEffect(() => {
    void reload();
  }, [reload, refreshKey]);

  useEffect(
    () => () => {
      latestRequest.current += 1;
    },
    [],
  );

  return { state, reload };
}
