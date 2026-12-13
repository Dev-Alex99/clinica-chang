import type { ReactNode } from "react";

/** One step of a {@link ProductTour}. Steps are data: a list per profile, combined per account. */
export interface ProductTourStep {
  /** Stable key; a step shared by two profiles appears once. */
  readonly id: string;
  /** Short, in sentence case: what the highlighted thing is. */
  readonly title: string;
  /** One or two sentences that make sense on their own (screen readers may not see the target). */
  readonly body: string;
  /**
   * CSS selectors of the element to spotlight, tried in order; the first one shown on screen wins
   * (the bar entry from 1024 px, the Menu button below). None: a centred step with no spotlight.
   */
  readonly targets?: readonly string[];
  /**
   * A sentence added to the body when the spotlight falls on the target matched by that selector
   * (on a phone, "Acesse no menu ☰." when the bar entry gives way to the Menu button).
   */
  readonly targetNotes?: Readonly<Record<string, string>>;
  /** The page where the targets live; the tour goes there first when it is elsewhere. */
  readonly route?: string;
  /** A small illustration for a step without a target (never patient data). */
  readonly media?: ReactNode;
}

export interface Box {
  readonly top: number;
  readonly left: number;
  readonly width: number;
  readonly height: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

/** Where the step card goes: under or over its target, centred, or as a sheet at the bottom. */
export type CardPlacement =
  | { readonly mode: "anchored"; readonly top: number; readonly left: number }
  | { readonly mode: "centered" }
  | { readonly mode: "sheet" };

/** Below this viewport width the card is a sheet anchored to the bottom edge. */
export const SHEET_BELOW_PX = 640;
/** Room between the spotlight and the card, and between the card and the viewport's edges. */
export const CARD_GAP_PX = 12;

/**
 * Places the card of a step: a bottom sheet on narrow screens, centred without a target, else
 * under the target, over it when there is no room below, and clamped inside the viewport.
 */
export function placeTourCard(target: Box | null, card: Size, viewport: Size): CardPlacement {
  if (viewport.width < SHEET_BELOW_PX) {
    return { mode: "sheet" };
  }
  if (target === null) {
    return { mode: "centered" };
  }
  const maxLeft = viewport.width - card.width - CARD_GAP_PX;
  const left = Math.max(CARD_GAP_PX, Math.min(target.left, maxLeft));
  const below = target.top + target.height + CARD_GAP_PX;
  if (below + card.height <= viewport.height - CARD_GAP_PX) {
    return { mode: "anchored", top: below, left };
  }
  const above = target.top - CARD_GAP_PX - card.height;
  if (above >= CARD_GAP_PX) {
    return { mode: "anchored", top: above, left };
  }
  return {
    mode: "anchored",
    top: Math.max(CARD_GAP_PX, viewport.height - card.height - CARD_GAP_PX),
    left,
  };
}

/** Whether `pathname` is `route` or a page under it. */
export function isOnRoute(pathname: string, route: string): boolean {
  return pathname === route || pathname.startsWith(`${route}/`);
}

/** The steps of several profiles in order, each shared step once, and `lastId` moved to the end. */
export function combineTourSteps(
  lists: readonly (readonly ProductTourStep[])[],
  lastId?: string,
): ProductTourStep[] {
  const seen = new Set<string>();
  const combined: ProductTourStep[] = [];
  for (const step of lists.flat()) {
    if (!seen.has(step.id)) {
      seen.add(step.id);
      combined.push(step);
    }
  }
  const lastIndex = combined.findIndex((step) => step.id === lastId);
  if (lastIndex >= 0) {
    combined.push(...combined.splice(lastIndex, 1));
  }
  return combined;
}

/** Shown on screen: laid out and not hidden by `display`, `visibility` or a closed ancestor. */
export function isShownOnScreen(element: Element): boolean {
  if (typeof element.checkVisibility === "function") {
    return element.checkVisibility({ visibilityProperty: true });
  }
  return element.getClientRects().length > 0;
}

/** The first element of `selectors` that is shown on screen, or `null`. */
export function findTourTarget(root: ParentNode, selectors: readonly string[]): Element | null {
  for (const selector of selectors) {
    for (const element of root.querySelectorAll(selector)) {
      if (isShownOnScreen(element)) {
        return element;
      }
    }
  }
  return null;
}

/** The step's body, with the note of the selector its `target` matched, if it has one. */
export function tourStepBody(step: ProductTourStep, target: Element | null): string {
  if (target === null || step.targetNotes === undefined) {
    return step.body;
  }
  const note = Object.entries(step.targetNotes).find(([selector]) => target.matches(selector));
  return note === undefined ? step.body : `${step.body} ${note[1]}`;
}
