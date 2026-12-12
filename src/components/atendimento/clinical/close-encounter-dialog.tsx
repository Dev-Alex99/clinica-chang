"use client";

import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { DialogFrame } from "@/components/ui/dialog-frame";
import { Form } from "@/components/ui/form";
import type { CopyForwardSectionKey } from "@/lib/clinical/copy-forward";
import type { EncounterImmunotherapy } from "@/lib/immunotherapy/immunotherapy-schemas";
import { ImmunotherapyCloseNotice } from "../immunotherapy/immunotherapy-close-notice";
import { CopiedSectionsWarning } from "./copied-sections-warning";

export interface CloseEncounterChoice {
  readonly followUp: { readonly days: number } | null;
  readonly promotePrimaryCid: boolean;
  /** Call the next patient of the queue once the encounter is closed. */
  readonly callNext: boolean;
}

/** What the dialog shows about the encounter, loaded when it opens. */
export interface CloseEncounterContext {
  readonly primaryCid: string | null;
  /** `null` while unknown: the "add to active problems" offer then stays hidden. */
  readonly cidIsActiveProblem: boolean | null;
  /** Titles of the documents issued in this encounter (not revoked); `null` when they did not load. */
  readonly documents: readonly string[] | null;
  /** Return proposed by default: the prontuário's "Retorno em" or the specialty's default. */
  readonly defaultFollowUpDays: number | null;
  /** Sections copied from the last consultation and not edited since (copy-forward, D7). */
  readonly uneditedCopiedSections: readonly CopyForwardSectionKey[];
  /** The encounter's doses awaiting a reaction and the next date (spec 04, D7); `null` if unknown. */
  readonly immunotherapy: EncounterImmunotherapy | null;
}

export interface CloseEncounterDialogProps {
  readonly context: CloseEncounterContext;
  /** Whether "Chamar o próximo paciente" starts checked. */
  readonly callNext: boolean;
  readonly isClosing: boolean;
  readonly onCancel: () => void;
  readonly onConfirm: (choice: CloseEncounterChoice) => void;
  /** "Só assinar": signs the prontuário and leaves the encounter open. */
  readonly onSignOnly: () => void;
}

const MAX_FOLLOW_UP_DAYS = 3650;

/** The return interval the close proposes: the prontuário's own, else the specialty's (spec 03, D10). */
export function proposedFollowUpDays(
  payloadDays: number | null | undefined,
  specialtyDays: number | null,
): number | null {
  if (payloadDays !== null && payloadDays !== undefined && payloadDays >= 1) {
    return payloadDays;
  }
  return specialtyDays;
}

function parseDays(raw: string): number | null {
  const days = Number.parseInt(raw.trim(), 10);
  return Number.isInteger(days) &&
    String(days) === raw.trim() &&
    days >= 1 &&
    days <= MAX_FOLLOW_UP_DAYS
    ? days
    : null;
}

/**
 * The one confirmation of "Assinar e finalizar…" (spec 05, D5): CID, documents, the return for
 * the reception, the active problem and whether to call the next patient; "Só assinar" signs
 * without finishing. It opens on "Cancelar" (QA F05): an Enter never signs by accident.
 */
export function CloseEncounterDialog({
  context,
  callNext,
  isClosing,
  onCancel,
  onConfirm,
  onSignOnly,
}: CloseEncounterDialogProps) {
  const formId = useId();
  const [shouldCallNext, setShouldCallNext] = useState(callNext);
  const [days, setDays] = useState(
    context.defaultFollowUpDays === null ? "" : String(context.defaultFollowUpDays),
  );
  const [sendFollowUp, setSendFollowUp] = useState(context.defaultFollowUpDays !== null);
  const [promoteCid, setPromoteCid] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const canPromote = context.primaryCid !== null && context.cidIsActiveProblem === false;
  const confirmLabel = shouldCallNext
    ? "Assinar, finalizar e chamar próximo"
    : "Assinar e finalizar";

  function handleSubmit(): void {
    if (isClosing) {
      return;
    }
    const parsedDays = sendFollowUp ? parseDays(days) : null;
    if (sendFollowUp && parsedDays === null) {
      setError(`Informe o retorno em dias, de 1 a ${MAX_FOLLOW_UP_DAYS}.`);
      return;
    }
    setError(null);
    onConfirm({
      followUp: parsedDays === null ? null : { days: parsedDays },
      promotePrimaryCid: canPromote && promoteCid,
      callNext: shouldCallNext,
    });
  }

  return (
    <DialogFrame
      title="Assinar e finalizar"
      description="O prontuário assinado torna-se definitivo; correções futuras entram como adendo."
      busy={isClosing}
      onClose={onCancel}
      actions={
        <>
          <Button data-autofocus data-dialog-dismiss disabled={isClosing} onClick={onCancel}>
            Cancelar
          </Button>
          <Button disabled={isClosing} onClick={onSignOnly}>
            Só assinar
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={isClosing}>
            {confirmLabel}
          </Button>
        </>
      }
    >
      <Form id={formId} onSubmit={handleSubmit} className="space-y-4">
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-sm text-neutral-900">
          <dt className="font-semibold">CID principal</dt>
          <dd>{context.primaryCid ?? "Não informado"}</dd>
          <dt className="font-semibold">Documentos emitidos</dt>
          <dd>
            {context.documents === null
              ? "Não foi possível carregar os documentos."
              : context.documents.length === 0
                ? "Nenhum documento emitido."
                : context.documents.join(", ")}
          </dd>
        </dl>

        <CopiedSectionsWarning sections={context.uneditedCopiedSections} />
        <ImmunotherapyCloseNotice immunotherapy={context.immunotherapy} />

        <fieldset className="space-y-2 rounded-lg border border-neutral-200 p-3">
          <legend className="px-1 text-sm font-semibold text-neutral-900">Retorno</legend>
          <label className="flex items-center gap-2 text-sm text-neutral-900">
            <input
              type="checkbox"
              checked={sendFollowUp}
              onChange={(event) => setSendFollowUp(event.target.checked)}
              className="size-4 accent-primary-600"
            />
            Enviar sugestão à recepção
          </label>
          <label className="flex items-center gap-2 text-sm text-neutral-900">
            Retorno em
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={MAX_FOLLOW_UP_DAYS}
              aria-label="Retorno em dias"
              value={days}
              onChange={(event) => {
                // Typing a number is asking for the return; clearing it is not.
                setDays(event.target.value);
                setSendFollowUp(event.target.value.trim().length > 0);
              }}
              className="w-20 rounded-md border border-neutral-300 px-2 py-1 text-sm tabular-nums"
            />
            dias
          </label>
        </fieldset>

        {canPromote && (
          <label className="flex items-center gap-2 text-sm text-neutral-900">
            <input
              type="checkbox"
              checked={promoteCid}
              onChange={(event) => setPromoteCid(event.target.checked)}
              className="size-4 accent-primary-600"
            />
            Adicionar CID {context.primaryCid} aos problemas ativos
          </label>
        )}

        <label className="flex items-center gap-2 text-sm font-medium text-neutral-900">
          <input
            type="checkbox"
            checked={shouldCallNext}
            onChange={(event) => setShouldCallNext(event.target.checked)}
            className="size-4 accent-primary-600"
          />
          Chamar o próximo paciente
        </label>

        {error !== null && (
          <p role="alert" className="text-sm font-medium text-danger-800">
            {error}
          </p>
        )}
      </Form>
    </DialogFrame>
  );
}
