/**
 * Browser-wide session state shared by every authenticated screen: lets any request
 * report an expired session so the user can sign in again without leaving the page.
 */
type Listener = () => void;

let isExpired = false;
let isScreenLocked = false;
let epoch = 0;
/** Aborted when the user signs out; replaced when a new session begins in the same tab. */
let signOutController = new AbortController();
const stateListeners = new Set<Listener>();
const restoredListeners = new Set<Listener>();
const signOutListeners = new Set<Listener>();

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

/** Runs when the user starts signing out: live connections (event streams) close then. */
export function subscribeSignOut(listener: Listener): () => void {
  signOutListeners.add(listener);
  return () => {
    signOutListeners.delete(listener);
  };
}

/**
 * Aborted once the user starts signing out. Every request and stream of the session ties to
 * it, so none of them reaches the server after the logout and comes back with a 401.
 */
export function getSignOutSignal(): AbortSignal {
  return signOutController.signal;
}

export function isSigningOut(): boolean {
  return signOutController.signal.aborted;
}

/** The user is leaving: cancels the session's requests and closes its streams. */
export function beginSignOut(): void {
  if (isSigningOut()) {
    return;
  }
  epoch += 1;
  signOutController.abort();
  emit(signOutListeners);
}

/**
 * Ignored while the screen is locked, while the user signs out, or for requests started in a
 * previous session period.
 */
export function reportSessionExpired(requestEpoch: number): void {
  if (isScreenLocked || isSigningOut() || requestEpoch !== epoch || isExpired) {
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

/** A new session period begins: after re-authenticating in place or signing in again. */
export function notifySessionRestored(): void {
  if (isSigningOut()) {
    signOutController = new AbortController();
  }
  isExpired = false;
  isScreenLocked = false;
  epoch += 1;
  emit(stateListeners);
  emit(restoredListeners);
}
