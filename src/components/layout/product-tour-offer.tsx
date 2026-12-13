"use client";

import { useId } from "react";
import { CuraDeskMark } from "@/components/brand/curadesk-logo";
import { planFocusReturn, returnFocus } from "@/components/shared/focus-return";
import { Button } from "@/components/ui/button";

/** About how long a step takes to read and look at. */
const SECONDS_PER_STEP = 10;

/** "Leva cerca de um minuto.", or of N minutes, from the number of steps. */
export function tourDurationText(stepCount: number): string {
  const minutes = Math.max(1, Math.round((stepCount * SECONDS_PER_STEP) / 60));
  return minutes === 1 ? "Leva cerca de um minuto." : `Leva cerca de ${minutes} minutos.`;
}

export interface ProductTourOfferProps {
  /** "Conhecer o CuraDesk". */
  readonly title: string;
  readonly stepCount: number;
  readonly onStart: () => void;
  readonly onDismiss: () => void;
}

/**
 * The offer of the first-run tour: a card at the bottom right (a sheet at the bottom on a phone)
 * that waits beside the page without taking the focus or blocking anything (guide
 * `persistent-app-tours`). "Pular tour" is final; the account menu can still start it. The offer
 * leaves with its buttons, so the focus goes to the page's `<main>`, never to `<body>`.
 */
export function ProductTourOffer({ title, stepCount, onStart, onDismiss }: ProductTourOfferProps) {
  const titleId = useId();
  return (
    <aside
      aria-labelledby={titleId}
      className="fixed inset-x-3 bottom-3 z-40 flex flex-col gap-3 rounded-lg border border-neutral-200 bg-white p-4 text-neutral-900 shadow-lg transition-[translate] duration-300 ease-out starting:translate-y-3 motion-reduce:transition-none sm:inset-x-auto sm:right-4 sm:bottom-4 sm:w-[22rem]"
    >
      <div className="flex items-start gap-3">
        <CuraDeskMark className="h-9 w-9 shrink-0" decorative />
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id={titleId} className="text-base font-semibold text-neutral-900">
            {title}
          </h2>
          <p className="text-sm text-neutral-700">
            Um passeio de {stepCount} passos pelo que você mais vai usar.{" "}
            {tourDurationText(stepCount)}
          </p>
          <p className="text-xs text-neutral-600">
            Dá para rever quando quiser, no menu da sua conta.
          </p>
        </div>
      </div>
      <div className="flex justify-end gap-2">
        <Button
          onClick={() => {
            onDismiss();
            returnFocus(planFocusReturn(null));
          }}
        >
          Pular tour
        </Button>
        <Button variant="primary" onClick={onStart}>
          Começar o tour
        </Button>
      </div>
    </aside>
  );
}
