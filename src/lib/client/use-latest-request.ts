"use client";

import { useCallback, useRef } from "react";

/**
 * Guards against out-of-order responses: `begin()` returns a check that stays `true`
 * only until a newer request of the same kind begins.
 */
export function useLatestRequest(): () => () => boolean {
  const sequenceRef = useRef(0);
  return useCallback(() => {
    sequenceRef.current += 1;
    const ticket = sequenceRef.current;
    return () => ticket === sequenceRef.current;
  }, []);
}
