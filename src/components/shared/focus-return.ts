/**
 * Where the focus goes when a dialog (or anything that took the focus) closes: back to the
 * element that opened it; if that element left the page or cannot take the focus, to the
 * nearest surviving container marked `data-focus-return` around it (a card, a row, a column),
 * found again by its key if it was re-rendered elsewhere; otherwise to `<main>`. Never to
 * `<body>`, where a keyboard or screen-reader user loses their place.
 */
export interface FocusReturnPlan {
  readonly opener: HTMLElement | null;
  /** The `data-focus-return` containers around the opener, nearest first. */
  readonly anchors: readonly FocusAnchor[];
}

interface FocusAnchor {
  readonly element: HTMLElement;
  readonly key: string;
}

const ANCHOR_ATTRIBUTE = "data-focus-return";

/** Records the way back from `active`, the element focused before the dialog opened. */
export function planFocusReturn(active: Element | null): FocusReturnPlan {
  const opener =
    active instanceof HTMLElement && active !== active.ownerDocument.body ? active : null;
  const anchors: FocusAnchor[] = [];
  let current = opener?.closest<HTMLElement>(`[${ANCHOR_ATTRIBUTE}]`) ?? null;
  while (current !== null) {
    anchors.push({ element: current, key: current.getAttribute(ANCHOR_ATTRIBUTE) ?? "" });
    current = current.parentElement?.closest<HTMLElement>(`[${ANCHOR_ATTRIBUTE}]`) ?? null;
  }
  return { opener, anchors };
}

function findAnchor(anchor: FocusAnchor): HTMLElement | null {
  if (anchor.element.isConnected) {
    return anchor.element;
  }
  if (anchor.key.length === 0) {
    return null;
  }
  return document.querySelector<HTMLElement>(`[${ANCHOR_ATTRIBUTE}="${CSS.escape(anchor.key)}"]`);
}

function* candidates(plan: FocusReturnPlan): Generator<HTMLElement> {
  if (plan.opener?.isConnected === true) {
    yield plan.opener;
  }
  for (const anchor of plan.anchors) {
    const element = findAnchor(anchor);
    if (element !== null) {
      yield element;
    }
  }
  const main = document.querySelector("main");
  if (main !== null) {
    yield main;
  }
}

/** Focuses the first candidate that takes the focus; returns it. */
function focusFirst(plan: FocusReturnPlan): HTMLElement | null {
  for (const element of candidates(plan)) {
    // A container is not focusable by itself: let script focus it without adding a tab stop.
    if (element !== plan.opener && !element.hasAttribute("tabindex")) {
      element.setAttribute("tabindex", "-1");
    }
    element.focus({ preventScroll: element !== plan.opener });
    if (document.activeElement === element) {
      return element;
    }
  }
  return null;
}

function focusIsLost(): boolean {
  return document.activeElement === null || document.activeElement === document.body;
}

let stopGuard: (() => void) | null = null;

/**
 * Focuses the plan's target now and, while the focus stays there and until the user presses a
 * key or a pointer, moves it on if that target is removed (a list reloading after the action).
 */
export function returnFocus(plan: FocusReturnPlan): void {
  stopGuard?.();
  let target = focusFirst(plan);
  if (target === null) {
    return;
  }

  const observer = new MutationObserver(() => {
    if (target !== null && !target.isConnected && focusIsLost()) {
      target = focusFirst(plan);
    }
  });
  function onFocusIn(event: FocusEvent): void {
    if (event.target !== target) {
      stop();
    }
  }
  function stop(): void {
    observer.disconnect();
    document.removeEventListener("pointerdown", stop, true);
    document.removeEventListener("keydown", stop, true);
    document.removeEventListener("focusin", onFocusIn, true);
    if (stopGuard === stop) {
      stopGuard = null;
    }
  }
  observer.observe(document.body, { childList: true, subtree: true });
  document.addEventListener("pointerdown", stop, true);
  document.addEventListener("keydown", stop, true);
  document.addEventListener("focusin", onFocusIn, true);
  stopGuard = stop;
}
