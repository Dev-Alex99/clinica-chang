"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useState } from "react";

/** The query parameter the agenda uses for the same filter, so both read alike. */
const PROFESSIONAL_PARAM = "profissional";

/**
 * The queue's professional filter (F16), kept in the address (`?profissional=`) so a reload shows
 * the same queue. Only a professional of the clinic's catalog filters; anything else in the
 * address shows every professional. The catalog may arrive after the first render, so the value
 * read from the address is kept and checked against the list on every render.
 */
export function useQueueProfessionalFilter(
  professionals: readonly { readonly id: string }[],
): readonly [string, (professionalId: string) => void] {
  const searchParams = useSearchParams();
  const [requested, setRequested] = useState(() => searchParams.get(PROFESSIONAL_PARAM) ?? "");

  const choose = useCallback((professionalId: string): void => {
    setRequested(professionalId);
    const url = new URL(window.location.href);
    if (professionalId.length > 0) {
      url.searchParams.set(PROFESSIONAL_PARAM, professionalId);
    } else {
      url.searchParams.delete(PROFESSIONAL_PARAM);
    }
    // No navigation: the queue is already on screen, only the address changes.
    window.history.replaceState(
      window.history.state,
      "",
      `${url.pathname}${url.search}${url.hash}`,
    );
  }, []);

  const known = professionals.some((professional) => professional.id === requested);
  return [known ? requested : "", choose];
}
