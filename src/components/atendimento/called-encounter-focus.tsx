"use client";

import { useEffect, useRef } from "react";

/** Query parameter "Assinar, finalizar e chamar próximo" lands on: the encounter it called. */
export const CALLED_ENCOUNTER_PARAM = "chamado";

/** Marks a card's "Iniciar Atendimento" button with its encounter id. */
export const START_ENCOUNTER_ATTRIBUTE = "data-start-encounter";

/**
 * After the one-click close (spec 03, D10) the home opens with `?chamado=<id>`: once that card is
 * on screen, its "Iniciar Atendimento" gets the focus, so `Enter` starts the next consultation.
 */
export function useFocusCalledEncounter(calledEncounters: readonly { readonly id: string }[]): void {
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
    const button = Array.from(document.querySelectorAll<HTMLElement>(`[${START_ENCOUNTER_ATTRIBUTE}]`)).find(
      (element) => element.getAttribute(START_ENCOUNTER_ATTRIBUTE) === calledId,
    );
    if (button !== undefined) {
      button.focus();
      isDone.current = true;
    }
  }, [calledEncounters]);
}

/** The "Próximos na Fila" empty state, also what the one-click close lands on when nobody waits. */
export function EmptyWaitingQueue() {
  return (
    <div className="rounded-2xl border border-[#C3E7EC]/80 bg-white p-8 text-center shadow-xs">
      <p className="text-sm font-semibold text-[#263547]">Nenhum paciente aguardando no momento.</p>
      <p className="mt-1 text-xs text-slate-500">
        Você será notificado assim que a recepção encaminhar o próximo.
      </p>
    </div>
  );
}
