"use client";

import { useId } from "react";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/client/api-fetch";
import { formatDateBahia, psychologyCarryOverResponseSchema } from "./workspace-model";
import type { PsychologyCarryOverDto } from "./workspace-model";

type CarriableFocus = PsychologyCarryOverDto & { readonly nextSessionFocus: string };

/** The previous session, when it planned a focus worth showing. */
export function carriableFocus(carryOver: PsychologyCarryOverDto | null): CarriableFocus | null {
  const focus = carryOver?.nextSessionFocus ?? null;
  return carryOver === null || focus === null || focus.trim().length === 0
    ? null
    : { ...carryOver, nextSessionFocus: focus };
}

export interface PsychologyCarryOverCardProps {
  readonly carryOver: CarriableFocus;
  readonly disabled: boolean;
  /** Puts the focus at the start of "Evolução da sessão". */
  readonly onUse: (focus: string) => void;
}

/** The focus the psychologist planned at the end of her last signed session (spec 03, D13). */
export function PsychologyCarryOverCard({
  carryOver,
  disabled,
  onUse,
}: PsychologyCarryOverCardProps) {
  const titleId = useId();
  const date = formatDateBahia(carryOver.signedAt);
  const reference =
    carryOver.sessionNumber === null ? date : `nº ${carryOver.sessionNumber}, ${date}`;
  return (
    <section aria-labelledby={titleId} className="rounded-lg bg-primary-50 px-3 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id={titleId} className="text-sm font-semibold tabular-nums text-primary-800">
          Foco planejado na sessão anterior ({reference})
        </h3>
        <Button
          variant="secondary"
          size="sm"
          disabled={disabled}
          onClick={() => onUse(carryOver.nextSessionFocus)}
        >
          Usar como ponto de partida
        </Button>
      </div>
      <p className="mt-1.5 max-w-prose whitespace-pre-wrap text-base text-neutral-900">
        {carryOver.nextSessionFocus}
      </p>
    </section>
  );
}

/** `focus` followed by what the evolution already holds, separated by a blank line. */
export function prependFocus(focus: string, evolution: string): string {
  return evolution.trim().length === 0 ? focus : `${focus}\n\n${evolution}`;
}

/** The previous session focus is an aid: when it cannot be loaded, the session starts without it. */
export async function loadCarryOver(encounterId: string): Promise<PsychologyCarryOverDto | null> {
  try {
    const response = await apiFetch(
      `/api/v1/psychology-records/carry-over?encounterId=${encodeURIComponent(encounterId)}`,
      { method: "GET", credentials: "same-origin", cache: "no-store" },
    );
    if (!response.ok) {
      return null;
    }
    const parsed = psychologyCarryOverResponseSchema.safeParse(
      await response.json().catch(() => null),
    );
    return parsed.success ? parsed.data.data : null;
  } catch {
    return null;
  }
}
