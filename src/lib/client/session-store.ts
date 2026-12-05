/**
 * Browser-wide session state shared by every authenticated screen: lets any request
 * report an expired session so the user can sign in again without leaving the page.
 */
type Listener = () => void;

let isExpired = false;
let isScreenLocked = false;
let epoch = 0;
const stateListeners = new Set<Listener>();
const restoredListeners = new Set<Listener>();

function emit(listeners: ReadonlySet<Listener>): void {
  for (const listener of listeners) {
    listener();
  }
}

export function subscribeSessionState(listener: Listener): () => void {
  stateListeners.add(listener);
  return () => {
    stateListeners.delete(listener);
  };
}

export function subscribeSessionRestored(listener: Listener): () => void {
  restoredListeners.add(listener);
  return () => {
    restoredListeners.delete(listener);
  };
}

export function getSessionExpiredSnapshot(): boolean {
  return isExpired;
}

/** Identifies the current session period; changes on lock and on re-authentication. */
export function getSessionEpoch(): number {
  return epoch;
}

/** Ignored while the screen is locked, or for requests started in a previous session period. */
export function reportSessionExpired(requestEpoch: number): void {
  if (isScreenLocked || requestEpoch !== epoch || isExpired) {
    return;
  }
  isExpired = true;
  emit(stateListeners);
}

export function setScreenLockActive(locked: boolean): void {
  if (isScreenLocked === locked) {
    return;
  }
  isScreenLocked = locked;
  epoch += 1;
  if (locked && isExpired) {
    isExpired = false;
    emit(stateListeners);
  }
}

export function notifySessionRestored(): void {
  isExpired = false;
  isScreenLocked = false;
  epoch += 1;
  emit(stateListeners);
  emit(restoredListeners);
}
