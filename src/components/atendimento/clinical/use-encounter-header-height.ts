"use client";

import { useLayoutEffect } from "react";
import type { RefObject } from "react";

export const ENCOUNTER_HEADER_HEIGHT_PROPERTY = "--encounter-header-h";

/**
 * Publishes the patient's sticky bar height as `--encounter-header-h` on `:root`, so the context
 * sidebar sticks right under it (spec 05/10) however many rows the bar takes at this width.
 * Writes only when the height changes, and removes the property when the bar unmounts.
 */
export function useEncounterHeaderHeight(headerRef: RefObject<HTMLElement | null>): void {
  useLayoutEffect(() => {
    const header = headerRef.current;
    if (header === null) {
      return;
    }
    const root = document.documentElement;
    let published = "";
    const publish = (): void => {
      const value = `${Math.round(header.getBoundingClientRect().height)}px`;
      if (value !== published) {
        published = value;
        root.style.setProperty(ENCOUNTER_HEADER_HEIGHT_PROPERTY, value);
      }
    };
    publish();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(publish);
    observer?.observe(header);
    return () => {
      observer?.disconnect();
      root.style.removeProperty(ENCOUNTER_HEADER_HEIGHT_PROPERTY);
    };
  }, [headerRef]);
}
