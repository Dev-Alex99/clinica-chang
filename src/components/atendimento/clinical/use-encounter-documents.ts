"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/client/api-fetch";
import { clinicalDocumentListResponseSchema, UNEXPECTED_RESPONSE_MESSAGE } from "./api-schemas";
import type { ClinicalDocumentDto } from "./api-schemas";
import { extractApiErrorMessage } from "./types";

export interface EncounterDocuments {
  readonly documents: readonly ClinicalDocumentDto[];
  readonly isLoading: boolean;
  readonly reload: () => Promise<void>;
}

/** The documents issued in the encounter, loaded on mount and after each issue or revocation. */
export function useEncounterDocuments(
  encounterId: string,
  onError: (message: string) => void,
  onCountChange: ((count: number) => void) | undefined,
): EncounterDocuments {
  const [documents, setDocuments] = useState<readonly ClinicalDocumentDto[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const reload = useCallback(async (): Promise<void> => {
    setIsLoading(true);
    try {
      const response = await apiFetch(
        `/api/v1/documents?encounterId=${encodeURIComponent(encounterId)}`,
        { method: "GET", credentials: "same-origin", cache: "no-store" },
      );
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        onError(extractApiErrorMessage(json, "Não foi possível carregar os documentos emitidos."));
        return;
      }
      const parsed = clinicalDocumentListResponseSchema.safeParse(json);
      if (!parsed.success) {
        onError(UNEXPECTED_RESPONSE_MESSAGE);
        return;
      }
      setDocuments(parsed.data.data);
      onCountChange?.(parsed.data.data.length);
    } catch {
      onError("Erro de comunicação ao listar documentos clínicos.");
    } finally {
      setIsLoading(false);
    }
  }, [encounterId, onError, onCountChange]);

  useEffect(() => {
    void reload();
  }, [reload]);

  return { documents, isLoading, reload };
}
