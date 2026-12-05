"use client";

import { createContext, useContext } from "react";
import type { ReactNode } from "react";

export interface FeatureFlags {
  /** Browser speech recognition sends audio to the browser vendor; clinics must opt in (LGPD). */
  readonly voiceDictation: boolean;
}

const FeatureFlagsContext = createContext<FeatureFlags>({ voiceDictation: false });

export function FeatureFlagsProvider({
  flags,
  children,
}: {
  readonly flags: FeatureFlags;
  readonly children: ReactNode;
}) {
  return <FeatureFlagsContext value={flags}>{children}</FeatureFlagsContext>;
}

export function useFeatureFlags(): FeatureFlags {
  return useContext(FeatureFlagsContext);
}
