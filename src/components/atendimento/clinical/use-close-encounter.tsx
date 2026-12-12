"use client";

import { useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { z } from "zod";
import { CLINICAL_DOCUMENT_TYPE_LABELS } from "@/components/recepcao/types";
import { apiFetch } from "@/lib/client/api-fetch";
import type { CopyForwardSectionKey } from "@/lib/clinical/copy-forward";
import { clinicalDocumentListResponseSchema, UNEXPECTED_RESPONSE_MESSAGE } from "./api-schemas";
import {
  immunotherapyFollowUpDays,
  loadCloseImmunotherapy,
} from "../immunotherapy/immunotherapy-close-notice";
import { CloseEncounterDialog, proposedFollowUpDays } from "./close-encounter-dialog";
import type { CloseEncounterChoice, CloseEncounterContext } from "./close-encounter-dialog";
import { extractApiErrorMessage } from "./types";
import type { ClinicalRecordDto } from "./types";
import { patientSummaryResponseSchema } from "./use-patient-summary";

export const closeEncounterResponseSchema = z.object({
  data: z.object({
    encounter: z.object({
      id: z.string(),
      status: z.literal("FINISHED"),
      version: z.number().int(),
    }),
    nextCalled: z
      .object({ encounterId: z.string(), queueNumber: z.string(), patientDisplayName: z.string() })
      .nullable(),
    callNextFailed: z.boolean(),
  }),
});

/** Review I9: the close committed, only the call of the next patient failed. */
export const CALL_NEXT_FAILED_MESSAGE =
  "Prontuário assinado e atendimento finalizado, mas não foi possível chamar o próximo paciente. Chame-o pela fila.";

export type CloseEncounterResultDto = z.infer<typeof closeEncounterResponseSchema>["data"];

export interface UseCloseEncounterOptions {
  readonly encounterId: string;
  readonly patientId: string;
  readonly specialtyFollowUpDays: number | null;
  readonly encounterVersion: number;
  /** Saves the draft; resolves the saved record, or `null` (the workspace already explained why). */
  readonly saveForSignature: () => Promise<ClinicalRecordDto | null>;
  /** The "Retorno em" of the draft's clinical form, when it has one. */
  readonly draftFollowUpDays: () => number | null;
  /** The draft's copied sections not edited since the copy, warned about in the confirmation. */
  readonly uneditedCopiedSections: () => readonly CopyForwardSectionKey[];
  readonly onError: (message: string) => void;
  readonly onClosed: (result: CloseEncounterResultDto, callNext: boolean) => void;
  /** "Só assinar" in the dialog: sign the prontuário and keep the encounter open. */
  readonly onSignOnly: () => void;
}

interface OpenDialog {
  readonly record: ClinicalRecordDto;
  readonly callNext: boolean;
  readonly context: CloseEncounterContext;
}

async function getJson(url: string): Promise<{ readonly ok: boolean; readonly json: unknown }> {
  try {
    const response = await apiFetch(url, {
      method: "GET",
      credentials: "same-origin",
      cache: "no-store",
    });
    return { ok: response.ok, json: await response.json().catch(() => null) };
  } catch {
    return { ok: false, json: null };
  }
}

/** The encounter's issued documents and whether its primary CID already is an active problem. */
async function loadContext(
  options: UseCloseEncounterOptions,
  record: ClinicalRecordDto,
): Promise<CloseEncounterContext> {
  const query = `encounterId=${encodeURIComponent(options.encounterId)}`;
  const [documents, summary, immunotherapy] = await Promise.all([
    getJson(`/api/v1/documents?${query}`),
    getJson(`/api/v1/patients/${encodeURIComponent(options.patientId)}/summary?${query}`),
    loadCloseImmunotherapy(options.encounterId),
  ]);
  const parsedDocuments = clinicalDocumentListResponseSchema.safeParse(documents.json);
  const parsedSummary = patientSummaryResponseSchema.safeParse(summary.json);
  const problems =
    summary.ok && parsedSummary.success
      ? (parsedSummary.data.data.medical?.activeProblems ?? null)
      : null;
  const primaryCid = record.primaryCid10Code;
  return {
    primaryCid,
    cidIsActiveProblem:
      primaryCid === null || problems === null
        ? null
        : problems.some((problem) => problem.codeSystem === "CID10" && problem.code === primaryCid),
    documents:
      documents.ok && parsedDocuments.success
        ? parsedDocuments.data.data
            .filter((document) => document.revokedAt === null)
            .map(
              (document) =>
                document.payload.title ?? CLINICAL_DOCUMENT_TYPE_LABELS[document.documentType],
            )
        : null,
    // The prontuário's own return first, then the next immunotherapy application, then the specialty's.
    defaultFollowUpDays: proposedFollowUpDays(
      options.draftFollowUpDays(),
      immunotherapyFollowUpDays(immunotherapy, new Date()) ?? options.specialtyFollowUpDays,
    ),
    uneditedCopiedSections: options.uneditedCopiedSections(),
    immunotherapy,
  };
}

/**
 * "Assinar e finalizar…" (spec 03, D10; spec 05, D5): saves the draft, opens the one
 * confirmation and sends `POST /api/v1/encounters/:id/close`; `request(callNext)` only sets
 * whether "Chamar o próximo paciente" starts checked.
 */
export function useCloseEncounter(options: UseCloseEncounterOptions): {
  readonly isClosing: boolean;
  readonly isDialogOpen: boolean;
  readonly request: (callNext: boolean) => Promise<void>;
  readonly dialog: ReactNode;
} {
  const [open, setOpen] = useState<OpenDialog | null>(null);
  const [isPreparing, setIsPreparing] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  // The control that asked for the dialog ("Assinar e finalizar…", or the field of the shortcut):
  // it is disabled while the draft saves, so the dialog cannot see it as its opener (QA F05).
  const openerRef = useRef<HTMLElement | null>(null);
  const [returnFocus, setReturnFocus] = useState(false);

  // Runs after the dialog unmounted, so its own focus return cannot override this one.
  useEffect(() => {
    if (!returnFocus) return;
    setReturnFocus(false);
    const opener = openerRef.current;
    if (opener !== null && opener.isConnected) opener.focus();
  }, [returnFocus]);

  async function request(callNext: boolean): Promise<void> {
    if (isPreparing || isClosing || open !== null) {
      return;
    }
    openerRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setIsPreparing(true);
    try {
      const record = await options.saveForSignature();
      if (record !== null) {
        setOpen({ record, callNext, context: await loadContext(options, record) });
      }
    } finally {
      setIsPreparing(false);
    }
  }

  async function confirm(dialog: OpenDialog, choice: CloseEncounterChoice): Promise<void> {
    setIsClosing(true);
    try {
      const response = await apiFetch(
        `/api/v1/encounters/${encodeURIComponent(options.encounterId)}/close`,
        {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            recordExpectedUpdatedAt: dialog.record.updatedAt,
            encounterVersion: options.encounterVersion,
            followUp: choice.followUp,
            promotePrimaryCid: choice.promotePrimaryCid,
            callNext: choice.callNext,
          }),
        },
      );
      const json: unknown = await response.json().catch(() => null);
      setOpen(null);
      if (!response.ok) {
        options.onError(
          extractApiErrorMessage(json, "Não foi possível assinar e finalizar o atendimento."),
        );
        return;
      }
      const parsed = closeEncounterResponseSchema.safeParse(json);
      if (!parsed.success) {
        options.onError(UNEXPECTED_RESPONSE_MESSAGE);
        return;
      }
      if (parsed.data.data.callNextFailed) {
        // Stay on the signed encounter instead of going home as if nobody were waiting.
        options.onClosed(parsed.data.data, false);
        options.onError(CALL_NEXT_FAILED_MESSAGE);
        return;
      }
      options.onClosed(parsed.data.data, choice.callNext);
    } catch {
      setOpen(null);
      options.onError("Erro de comunicação ao assinar e finalizar o atendimento.");
    } finally {
      setIsClosing(false);
    }
  }

  return {
    isClosing: isPreparing || isClosing,
    isDialogOpen: open !== null,
    request,
    dialog:
      open === null ? null : (
        <CloseEncounterDialog
          context={open.context}
          callNext={open.callNext}
          isClosing={isClosing}
          onCancel={() => {
            setOpen(null);
            setReturnFocus(true);
          }}
          onConfirm={(choice) => void confirm(open, choice)}
          onSignOnly={() => {
            setOpen(null);
            options.onSignOnly();
          }}
        />
      ),
  };
}
