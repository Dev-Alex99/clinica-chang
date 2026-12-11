"use client";

import { useId, useState } from "react";
import type { FormEvent } from "react";
import { IMMUNOTHERAPY_REACTION_LABELS } from "@/lib/immunotherapy/immunotherapy-vocabulary";
import type { ImmunotherapyReactionGrade } from "@/lib/immunotherapy/immunotherapy-vocabulary";
import { recordReaction } from "./immunotherapy-api";

export interface ReactionControlsProps {
  readonly doseId: string;
  /** Who the dose was applied to, for the controls' accessible names. */
  readonly patientLabel: string;
  /** `LATE`: a local or systemic reaction reported after the immediate one (ticket 21, A11). */
  readonly onset?: "IMMEDIATE" | "LATE";
  readonly onRecorded: () => void;
}

const BUTTON = "rounded-lg px-3 py-1.5 text-xs font-semibold disabled:opacity-60 lg:min-h-9";

/**
 * The reaction to a dose (spec 04, D7): "Sem reação" with one click, or a local or systemic
 * reaction with its description. Grading pending clinical validation (Dra. Adalfa). After the
 * immediate reaction, a late one is local or systemic only, never "Sem reação" (ticket 21, A11).
 */
export function ReactionControls({
  doseId,
  patientLabel,
  onset = "IMMEDIATE",
  onRecorded,
}: ReactionControlsProps) {
  const late = onset === "LATE";
  const [open, setOpen] = useState(false);
  const [grade, setGrade] = useState<Exclude<ImmunotherapyReactionGrade, "NONE">>("LOCAL");
  const [detail, setDetail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const formId = useId();

  async function submit(chosen: ImmunotherapyReactionGrade, text?: string): Promise<void> {
    setBusy(true);
    const result = await recordReaction(
      doseId,
      chosen === "NONE"
        ? { grade: "NONE" }
        : { ...(late ? { onset: "LATE" as const } : {}), grade: chosen, detail: text },
    );
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    setError(null);
    setOpen(false);
    onRecorded();
  }

  function onSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (detail.trim().length === 0) {
      setError("Descreva a reação.");
      return;
    }
    void submit(grade, detail.trim());
  }

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {!late && (
          <button
            type="button"
            disabled={busy}
            aria-label={`Sem reação: ${patientLabel}`}
            onClick={() => void submit("NONE")}
            className={`${BUTTON} bg-[#1E7A84] text-white hover:bg-[#17626A]`}
          >
            Sem reação
          </button>
        )}
        <button
          type="button"
          disabled={busy}
          aria-expanded={open}
          aria-controls={formId}
          aria-label={`${late ? "Registrar reação tardia" : "Registrar reação"}: ${patientLabel}`}
          onClick={() => setOpen((value) => !value)}
          className={`${BUTTON} border border-slate-300 bg-white text-[#263547] hover:bg-slate-50`}
        >
          {late ? "Registrar reação tardia" : "Registrar reação"}
        </button>
      </div>
      {open && (
        <form
          id={formId}
          onSubmit={onSubmit}
          className="space-y-2 rounded-xl border border-[#C3E7EC] p-3"
          aria-label={`${late ? "Reação tardia" : "Reação"}: ${patientLabel}`}
        >
          <fieldset className="flex flex-wrap gap-3 text-xs text-[#263547]">
            <legend className="sr-only">Tipo de reação</legend>
            {(["LOCAL", "SYSTEMIC"] as const).map((option) => (
              <label key={option} className="flex items-center gap-1.5">
                <input
                  type="radio"
                  name={`${formId}-grade`}
                  checked={grade === option}
                  onChange={() => setGrade(option)}
                  className="size-4 accent-[#1E7A84]"
                />
                {IMMUNOTHERAPY_REACTION_LABELS[option]}
              </label>
            ))}
          </fieldset>
          <label className="block text-xs font-semibold text-[#263547]">
            Descrição da reação
            <textarea
              value={detail}
              required
              maxLength={2000}
              rows={2}
              onChange={(event) => setDetail(event.target.value)}
              className="mt-1 block w-full rounded-lg border border-slate-300 px-2 py-1 text-sm font-normal"
            />
          </label>
          <button
            type="submit"
            disabled={busy}
            className={`${BUTTON} bg-[#263547] text-white hover:bg-[#1B2735]`}
          >
            Salvar reação
          </button>
        </form>
      )}
      {error !== null && (
        <p role="alert" className="text-xs font-medium text-red-800">
          {error}
        </p>
      )}
    </div>
  );
}
