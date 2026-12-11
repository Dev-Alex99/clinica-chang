"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/client/api-fetch";
import { clinicalDocumentListResponseSchema, UNEXPECTED_RESPONSE_MESSAGE } from "./api-schemas";
import type { ClinicalDocumentDto } from "./api-schemas";

export interface LastPrescription {
  /** The patient's latest valid prescription, preferring one from an earlier encounter. */
  readonly document: ClinicalDocumentDto | null;
  readonly reload: () => void;
}

/** What "Repetir Última Receita" repeats: looked up on mount and after each issuance. */
export function useLastPrescription(
  patientId: string,
  encounterId: string,
  onError: (message: string | null) => void,
): LastPrescription {
  const [document, setDocument] = useState<ClinicalDocumentDto | null>(null);

  const load = useCallback(async (): Promise<void> => {
    try {
      const response = await apiFetch(`/api/v1/documents?patientId=${encodeURIComponent(patientId)}`, {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
      });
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

      const previousEncounterRx = validPrescriptions.find((doc) => doc.encounterId !== encounterId);
      setDocument(previousEncounterRx ?? validPrescriptions[0] ?? null);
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

  return { document, reload };
}
