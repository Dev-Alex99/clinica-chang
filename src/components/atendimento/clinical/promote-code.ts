"use client";

import { useCallback, useRef } from "react";
import { z } from "zod";
import { apiFetch } from "@/lib/client/api-fetch";
import type { CodeSystem } from "./clinical-codes";
import { extractApiErrorMessage } from "./types";

export const ALREADY_ACTIVE_MESSAGE = "Já consta nos problemas ativos";

/** Promotes one code chip to an active problem and resolves with the pt-BR outcome to show. */
export type PromoteCode = (system: CodeSystem, code: string) => Promise<string>;

const promoteResponseSchema = z.object({ created: z.boolean() });

interface UsePromoteCodeOptions {
  /** The saved prontuário's id, saving the draft first when it has never been saved. */
  readonly ensureRecordId: () => Promise<string | null>;
  /** Called after the problem was created or found, so the summary header reloads. */
  readonly onPromoted: () => void;
}

/**
 * "Adicionar aos problemas ativos" (spec 03, D4): `POST /api/v1/clinical-records/:id/promote-code`.
 * The returned function is stable, so memoized editors that receive it do not re-render.
 */
export function usePromoteCode(options: UsePromoteCodeOptions): PromoteCode {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  return useCallback(async (system: CodeSystem, code: string): Promise<string> => {
    try {
      const recordId = await optionsRef.current.ensureRecordId();
      if (recordId === null) {
        return "Salve o rascunho do prontuário antes de adicionar aos problemas ativos.";
      }
      const response = await apiFetch(
        `/api/v1/clinical-records/${encodeURIComponent(recordId)}/promote-code`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ system, code }),
        },
      );
      const json: unknown = await response.json().catch(() => null);
      const parsed = promoteResponseSchema.safeParse(json);
      if (!response.ok || !parsed.success) {
        return extractApiErrorMessage(json, "Não foi possível adicionar aos problemas ativos.");
      }
      optionsRef.current.onPromoted();
      return parsed.data.created
        ? `${code} adicionado aos problemas ativos.`
        : ALREADY_ACTIVE_MESSAGE;
    } catch {
      return "Erro de comunicação ao adicionar aos problemas ativos.";
    }
  }, []);
}
