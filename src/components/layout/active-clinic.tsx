"use client";

import { createContext, useContext } from "react";
import type { ReactNode } from "react";

const ActiveClinicNameContext = createContext<string | null>(null);

/** Set by the app shell: every clinic screen renders inside it, in the session's active clinic. */
export function ActiveClinicProvider({
  displayName,
  children,
}: {
  readonly displayName: string;
  readonly children: ReactNode;
}) {
  return (
    <ActiveClinicNameContext.Provider value={displayName}>
      {children}
    </ActiveClinicNameContext.Provider>
  );
}

/**
 * The active clinic's display name, for text a patient or a professional reads (messages,
 * declarations). There is no default clinic: outside the shell it throws rather than name one.
 */
export function useActiveClinicName(): string {
  const displayName = useContext(ActiveClinicNameContext);
  if (displayName === null) {
    throw new Error("useActiveClinicName must be used inside ActiveClinicProvider (the app shell)");
  }
  return displayName;
}
