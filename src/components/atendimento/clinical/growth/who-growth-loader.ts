"use client";

import { useEffect, useState } from "react";
import type { WhoGrowthModule } from "@/lib/clinical/pediatric-growth";

/**
 * The WHO growth tables (~0.5 MB of JSON) load in their own chunk, only when a growth view needs
 * them (Pediatria's growth summary, the growth-curve mode of "Evolução"); never with the workspace.
 */
let pending: Promise<WhoGrowthModule> | null = null;

export function loadWhoGrowth(): Promise<WhoGrowthModule> {
  pending ??= import("@/lib/clinical/calculators/who-growth").catch((error: unknown) => {
    pending = null;
    throw error;
  });
  return pending;
}

export type WhoGrowthState =
  | { readonly kind: "idle" }
  | { readonly kind: "loading" }
  | { readonly kind: "error" }
  | { readonly kind: "ready"; readonly who: WhoGrowthModule };

/** Loads the WHO tables once `enabled` turns true; stays idle before. */
export function useWhoGrowth(enabled: boolean): WhoGrowthState {
  const [state, setState] = useState<WhoGrowthState>({ kind: "idle" });
  useEffect(() => {
    if (!enabled) {
      return;
    }
    let cancelled = false;
    setState((current) => (current.kind === "ready" ? current : { kind: "loading" }));
    loadWhoGrowth().then(
      (who) => {
        if (!cancelled) setState({ kind: "ready", who });
      },
      () => {
        if (!cancelled) setState({ kind: "error" });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [enabled]);
  return state;
}
