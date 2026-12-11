"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** Query parameter "Assinar, finalizar e chamar próximo" lands on: the encounter it called. */
export const CALLED_ENCOUNTER_PARAM = "chamado";

/** Marks a card's "Iniciar Atendimento" button with its encounter id. */
export const START_ENCOUNTER_ATTRIBUTE = "data-start-encounter";

/** Marks a card's "Abrir Prontuário" link with its encounter id. */
export const OPEN_RECORD_ATTRIBUTE = "data-open-record";

function findMarked(attribute: string, encounterId: string): HTMLElement | undefined {
  return Array.from(document.querySelectorAll<HTMLElement>(`[${attribute}]`)).find(
    (element) => element.getAttribute(attribute) === encounterId,
  );
}

/**
 * Keeps the keyboard on the consultation's next step (spec 03, ticket 18): once a patient is
 * called, its "Iniciar Atendimento" gets the focus; once started, its "Abrir Prontuário". So
 * `Alt+C`, `Enter`, `Enter` go from the queue to the prontuário without a click or a `Tab`.
 * `isBusy` holds the focus while the card's buttons are disabled.
 */
export function useFocusNextStep(
  encounters: readonly unknown[],
  isBusy: boolean,
): (encounterId: string, status: string) => void {
  const [target, setTarget] = useState<{
    readonly encounterId: string;
    readonly attribute: string;
  } | null>(null);
  useEffect(() => {
    if (target === null || isBusy) {
      return;
    }
    const element = findMarked(target.attribute, target.encounterId);
    if (element !== undefined) {
      element.focus();
      setTarget(null);
    }
  }, [target, encounters, isBusy]);
  return useCallback((encounterId, status) => {
    const attribute =
      status === "CALLED"
        ? START_ENCOUNTER_ATTRIBUTE
        : status === "IN_PROGRESS"
          ? OPEN_RECORD_ATTRIBUTE
          : null;
    setTarget(attribute === null ? null : { encounterId, attribute });
  }, []);
}

/**
 * After the one-click close (spec 03, D10) the home opens with `?chamado=<id>`: once that card is
 * on screen, its "Iniciar Atendimento" gets the focus, so `Enter` starts the next consultation.
 */
export function useFocusCalledEncounter(
  calledEncounters: readonly { readonly id: string }[],
): void {
  const isDone = useRef(false);
  useEffect(() => {
    if (isDone.current) {
      return;
    }
    const calledId = new URLSearchParams(window.location.search).get(CALLED_ENCOUNTER_PARAM);
    if (calledId === null) {
      isDone.current = true;
      return;
    }
    if (!calledEncounters.some((encounter) => encounter.id === calledId)) {
      return;
    }
    const button = findMarked(START_ENCOUNTER_ATTRIBUTE, calledId);
    if (button !== undefined) {
      button.focus();
      isDone.current = true;
    }
  }, [calledEncounters]);
}

/** The "Próximos na Fila" empty state, also what the one-click close lands on when nobody waits. */
export function EmptyWaitingQueue() {
  return (
    <div className="rounded-2xl border border-neutral-200/80 bg-white p-8 text-center shadow-xs">
      <p className="text-sm font-semibold text-neutral-900">
        Nenhum paciente aguardando no momento.
      </p>
      <p className="mt-1 text-xs text-neutral-500">
        Você será notificado assim que a recepção encaminhar o próximo.
      </p>
    </div>
  );
}
