"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/client/api-fetch";
import { clinicalDocumentListResponseSchema, UNEXPECTED_RESPONSE_MESSAGE } from "./api-schemas";
import type { ClinicalDocumentDto } from "./api-schemas";

type PrescriptionItems = NonNullable<ClinicalDocumentDto["payload"]["items"]>;

/** What "Repetir Última Receita" loads: every form of one consultation's prescriptions. */
export interface RepeatablePrescription {
  readonly items: PrescriptionItems;
  readonly body: string;
}

export interface LastPrescription {
  /** The patient's latest consultation with valid prescriptions, preferring an earlier one. */
  readonly prescription: RepeatablePrescription | null;
  readonly reload: () => void;
}

/**
 * Review I5: a grouped issuance writes one document per printed form (simple, antimicrobial, RCE),
 * so the last prescription is every valid prescription of that consultation, merged in print
 * (issue) order, not only its newest form.
 */
function mergeConsultationPrescriptions(
  documents: readonly ClinicalDocumentDto[],
): RepeatablePrescription {
  const inPrintOrder = [...documents].sort(
    (a, b) => new Date(a.issuedAt).getTime() - new Date(b.issuedAt).getTime(),
  );
  const bodies = inPrintOrder
    .map((doc) => doc.payload.body.trim())
    .filter((body) => body.length > 0);
  return {
    items: inPrintOrder.flatMap((doc) => doc.payload.items ?? []),
    body: [...new Set(bodies)].join("\n\n"),
  };
}

/** What "Repetir Última Receita" repeats: looked up on mount and after each issuance. */
export function useLastPrescription(
  patientId: string,
  encounterId: string,
  onError: (message: string | null) => void,
): LastPrescription {
  const [prescription, setPrescription] = useState<RepeatablePrescription | null>(null);

  const load = useCallback(async (): Promise<void> => {
    try {
      const response = await apiFetch(
        `/api/v1/documents?patientId=${encodeURIComponent(patientId)}`,
        {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
        },
      );
      if (!response.ok) {
        return;
      }
      const json: unknown = await response.json().catch(() => null);
      const parsed = clinicalDocumentListResponseSchema.safeParse(json);
      if (!parsed.success) {
        onError(UNEXPECTED_RESPONSE_MESSAGE);
        return;
      }
      const validPrescriptions = parsed.data.data
        .filter(
          (doc) =>
            doc.documentType === "PRESCRIPTION" &&
            doc.revokedAt === null &&
            Array.isArray(doc.payload.items) &&
            doc.payload.items.length > 0,
        )
        .sort((a, b) => new Date(b.issuedAt).getTime() - new Date(a.issuedAt).getTime());

      const latest =
        validPrescriptions.find((doc) => doc.encounterId !== encounterId) ?? validPrescriptions[0];
      setPrescription(
        latest === undefined
          ? null
          : mergeConsultationPrescriptions(
              validPrescriptions.filter((doc) => doc.encounterId === latest.encounterId),
            ),
      );
    } catch {
      // Non-blocking previous prescription lookup
    }
  }, [patientId, encounterId, onError]);

  useEffect(() => {
    void load();
  }, [load]);

  const reload = useCallback(() => {
    void load();
  }, [load]);

  return { prescription, reload };
}
