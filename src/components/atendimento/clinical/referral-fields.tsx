"use client";

import { useState } from "react";
import { Field } from "@/components/ui/field";

/** Where an Encaminhamento sends the patient. */
export interface ReferralDraft {
  readonly targetSpecialty: string;
  readonly setTargetSpecialty: (value: string) => void;
  readonly destination: string;
  readonly setDestination: (value: string) => void;
  readonly hasInput: boolean;
  /** The fields the document request carries; empty ones are left out. */
  readonly payloadFields: () => Readonly<Record<string, string>>;
  readonly reset: () => void;
}

export function useReferralDraft(): ReferralDraft {
  const [targetSpecialty, setTargetSpecialty] = useState("");
  const [destination, setDestination] = useState("");
  const specialty = targetSpecialty.trim();
  const place = destination.trim();
  return {
    targetSpecialty,
    setTargetSpecialty,
    destination,
    setDestination,
    hasInput: specialty.length > 0 || place.length > 0,
    payloadFields: () => ({
      ...(specialty.length > 0 ? { targetSpecialty: specialty } : {}),
      ...(place.length > 0 ? { destination: place } : {}),
    }),
    reset: () => {
      setTargetSpecialty("");
      setDestination("");
    },
  };
}

export function ReferralFields({ draft }: { readonly draft: ReferralDraft }) {
  return (
    <div className="@container">
      <div className="grid gap-3 @sm:grid-cols-2">
        <Field label="Especialidade de destino">
          {(control) => (
            <input
              {...control}
              type="text"
              value={draft.targetSpecialty}
              onChange={(event) => {
                draft.setTargetSpecialty(event.target.value);
              }}
              placeholder="Cardiologia"
            />
          )}
        </Field>
        <Field label="Local ou profissional de destino">
          {(control) => (
            <input
              {...control}
              type="text"
              value={draft.destination}
              onChange={(event) => {
                draft.setDestination(event.target.value);
              }}
              placeholder="Ambulatório de especialidades, Dr(a)…"
            />
          )}
        </Field>
      </div>
    </div>
  );
}
