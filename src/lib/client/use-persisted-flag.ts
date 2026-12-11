"use client";

import { useCallback, useEffect, useState } from "react";

/**
 * A UI preference remembered in `localStorage` under `key`. Storage may be unavailable
 * (private mode, quota, disabled cookies): the flag then just lasts for the page's life.
 * It starts `false` and reads the stored value after mounting, so the server render matches.
 */
export function usePersistedFlag(key: string): readonly [boolean, (next: boolean) => void] {
  const [value, setValue] = useState(false);

  useEffect(() => {
    try {
      setValue(window.localStorage.getItem(key) === "true");
    } catch {
      // Storage unavailable: keep the default.
    }
  }, [key]);

  const update = useCallback(
    (next: boolean): void => {
      setValue(next);
      try {
        window.localStorage.setItem(key, String(next));
      } catch {
        // Storage unavailable: the preference is not remembered.
      }
    },
    [key],
  );

  return [value, update] as const;
}
