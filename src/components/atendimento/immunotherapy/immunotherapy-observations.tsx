"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ImmunotherapyObservation } from "@/lib/immunotherapy/immunotherapy-schemas";
import { fetchOwnObservations, formatClinicTime, useNow } from "./immunotherapy-api";
import { ReactionControls } from "./reaction-controls";

export interface ImmunotherapyObservationsProps {
  /** Bumped by the home page when the queue changes. */
  readonly refreshToken: number;
}

/**
 * "Em observação até HH:MM" on the doctor's home (spec 04, D7, OD8): the doctor who applied the
 * immunotherapy keeps seeing every patient under observation while calling the next one. The
 * times come from the server (`observation_ends_at`), so they survive leaving the workspace and
 * reloading. When an observation ends the row asks for the reaction and a polite live region
 * announces it once. Hidden when nobody is under observation.
 */
export function ImmunotherapyObservations({ refreshToken }: ImmunotherapyObservationsProps) {
  const [items, setItems] = useState<readonly ImmunotherapyObservation[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const announced = useRef<Set<string>>(new Set());
  const now = useNow();

  const load = useCallback(async () => {
    const result = await fetchOwnObservations();
    if (result.ok) {
      setItems(result.data);
      setError(null);
    } else {
      setError(result.message);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshToken]);

  useEffect(() => {
    const ended = items.filter(
      (item) => Date.parse(item.observationEndsAt) <= now && !announced.current.has(item.doseId),
    );
    if (ended.length > 0) {
      for (const item of ended) {
        announced.current.add(item.doseId);
      }
      setAnnouncement(
        ended
          .map((item) => `Observação de ${item.patientDisplayName} terminou: registre a reação.`)
          .join(" "),
      );
    }
  }, [items, now]);

  return (
    <section
      aria-labelledby="immunotherapy-observations-heading"
      className={items.length === 0 && error === null ? "sr-only" : "space-y-2"}
    >
      <h2
        id="immunotherapy-observations-heading"
        className="px-0.5 text-sm font-bold text-neutral-900"
      >
        Imunoterapia em observação
      </h2>
      {/* Always mounted, so screen readers announce the end of each observation. */}
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
      {error !== null && (
        <p
          role="alert"
          className="rounded-xl border border-danger-200 bg-danger-50 px-3 py-2 text-xs text-danger-800"
        >
          {error}
        </p>
      )}
      {items.length > 0 && (
        <ul className="divide-y divide-neutral-100 overflow-hidden rounded-2xl border border-warning-200 bg-white shadow-xs">
          {items.map((item) => {
            const ended = Date.parse(item.observationEndsAt) <= now;
            const until = formatClinicTime(item.observationEndsAt);
            return (
              <li
                key={item.doseId}
                className="flex flex-wrap items-start justify-between gap-3 px-3 py-2.5"
              >
                <div className="min-w-0 space-y-0.5">
                  <p className="text-xs font-semibold text-neutral-900">
                    {item.patientDisplayName}
                  </p>
                  <p
                    className={`text-[11px] font-semibold ${ended ? "text-danger-800" : "text-warning-800"}`}
                  >
                    {ended
                      ? `Observação encerrada às ${until}: registre a reação`
                      : `Em observação até ${until}`}
                  </p>
                  <p className="text-[11px] text-neutral-600">
                    Aplicada às {formatClinicTime(item.administeredAt)}
                  </p>
                </div>
                <ReactionControls
                  doseId={item.doseId}
                  patientLabel={item.patientDisplayName}
                  onRecorded={() => void load()}
                />
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
