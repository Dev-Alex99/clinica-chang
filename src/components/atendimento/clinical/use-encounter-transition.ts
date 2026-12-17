"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import type { EncounterStatus } from "@/db/schema/enums";
import { apiFetch } from "@/lib/client/api-fetch";
import { requestFailureMessage } from "@/lib/client/timed-fetch";
import { encounterTransitionResponseSchema, UNEXPECTED_RESPONSE_MESSAGE } from "./api-schemas";
import { extractApiErrorMessage } from "./types";

interface UseEncounterTransitionOptions {
  readonly encounterId: string;
  readonly encounterVersion: number;
  /** Shows an error or a success message (both `null` clears them). */
  readonly showFeedback: (error: string | null, success: string | null) => void;
  readonly onTransitioned: (status: EncounterStatus, version: number) => void;
}

/** Starts or finishes the encounter from the workspace header (optimistic version check). */
export function useEncounterTransition({
  encounterId,
  encounterVersion,
  showFeedback,
  onTransitioned,
}: UseEncounterTransitionOptions): {
  readonly isTransitioning: boolean;
  readonly transition: (targetStatus: EncounterStatus) => Promise<void>;
} {
  const router = useRouter();
  const [isTransitioning, setIsTransitioning] = useState(false);

  async function transition(targetStatus: EncounterStatus): Promise<void> {
    setIsTransitioning(true);
    showFeedback(null, null);

    try {
      // Finishing requires a signed prontuário, which can no longer hold unsaved edits.
      const response = await apiFetch(`/api/v1/encounters/${encounterId}/transition`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetStatus, version: encounterVersion }),
      });

      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        showFeedback(
          extractApiErrorMessage(json, "Não foi possível atualizar o status do atendimento."),
          null,
        );
        return;
      }

      const parsed = encounterTransitionResponseSchema.safeParse(json);
      if (!parsed.success) {
        showFeedback(UNEXPECTED_RESPONSE_MESSAGE, null);
        return;
      }
      onTransitioned(parsed.data.data.status, parsed.data.data.version);

      if (targetStatus === "FINISHED") {
        showFeedback(null, "Atendimento finalizado com sucesso.");
        router.refresh();
      } else {
        showFeedback(null, "Atendimento iniciado.");
      }
    } catch (error) {
      showFeedback(
        requestFailureMessage(error, "Erro de comunicação ao atualizar o status do atendimento."),
        null,
      );
    } finally {
      setIsTransitioning(false);
    }
  }

  return { isTransitioning, transition };
}
