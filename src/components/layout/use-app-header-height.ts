"use client";

import { useLayoutEffect } from "react";
import type { RefObject } from "react";

export const APP_HEADER_HEIGHT_PROPERTY = "--app-header-h";

/**
 * Publishes the app bar's height as `--app-header-h` on `:root` (spec 05, D3), for the
 * `top-app-header` utility of sticky page headers. Writes only when the height changes.
 */
export function useAppHeaderHeight(headerRef: RefObject<HTMLElement | null>): void {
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
        root.style.setProperty(APP_HEADER_HEIGHT_PROPERTY, value);
      }
    };
    publish();
    if (typeof ResizeObserver === "undefined") {
      return;
    }
    const observer = new ResizeObserver(publish);
    observer.observe(header);
    return () => {
      observer.disconnect();
    };
  }, [headerRef]);
}
