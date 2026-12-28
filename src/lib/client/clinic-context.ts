import { z } from "zod";
import type { ClinicId } from "@/db/clinic-id";

/** What the app shell needs to show, and let the user change, the active clinic. */
export interface ShellClinic {
  readonly clinicId: ClinicId;
  readonly displayName: string;
  readonly canSwitchClinic: boolean;
  /** Clinic-level LGPD opt-in for browser speech recognition dictation in clinical screens. */
  readonly voiceDictationEnabled: boolean;
}

/**
 * Header with the clinic a tab was rendered in. `apiFetch` sends it on every mutation and the
 * server answers 409 when it no longer matches the session's active clinic (spec 02, D3).
 */
export const CLINIC_ID_HEADER = "X-Clinic-Id";

/** Error codes of a request that ran without the clinic the tab believes it works in. */
const clinicContextErrorSchema = z.object({
  error: z.object({ code: z.enum(["CLINIC_CONTEXT_CHANGED", "CLINIC_SELECTION_REQUIRED"]) }),
});

type Listener = () => void;

let activeClinicId: string | null = null;
let contextChanged = false;
const listeners = new Set<Listener>();

/** Records the clinic this tab was rendered in; the app shell calls it on every render. */
export function rememberActiveClinic(clinicId: string): void {
  activeClinicId = clinicId;
}

export function getActiveClinicId(): string | null {
  return activeClinicId;
}

export function isClinicContextError(body: unknown): boolean {
  return clinicContextErrorSchema.safeParse(body).success;
}

export function reportClinicContextChanged(): void {
  if (contextChanged) {
    return;
  }
  contextChanged = true;
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeClinicContext(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getClinicContextChangedSnapshot(): boolean {
  return contextChanged;
}

/** Test helper: forgets the remembered clinic and any reported change. */
export function resetClinicContextForTests(): void {
  activeClinicId = null;
  contextChanged = false;
}
