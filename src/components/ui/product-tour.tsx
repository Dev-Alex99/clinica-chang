"use client";

import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties, KeyboardEvent, SyntheticEvent } from "react";
import { APP_HEADER_HEIGHT_PROPERTY } from "@/components/layout/use-app-header-height";
import { planFocusReturn, returnFocus } from "@/components/shared/focus-return";
import type { ProductTourOutcome } from "@/lib/product-tour/product-tour-outcomes";
import { Button } from "./button";
import { findTourTarget, isOnRoute, placeTourCard, tourStepBody } from "./product-tour-model";
import type { Box, CardPlacement, ProductTourStep } from "./product-tour-model";

export type { ProductTourStep } from "./product-tour-model";

export interface ProductTourProps {
  /** The tour's name, before the progress: "Conhecer o CuraDesk". */
  readonly label: string;
  readonly steps: readonly ProductTourStep[];
  /** The step to open on (a tour resumed after a page change). */
  readonly startAt?: number;
  /** The current page, to know whether a step's `route` must be opened first. */
  readonly pathname: string;
  /**
   * The step the tour already changed page for. If its route still does not match (a redirect),
   * the step is skipped instead of navigating again.
   */
  readonly arrivedFor?: number | null;
  /** Opens `route` for step `index`; the page that mounts there resumes the tour. */
  readonly onNavigate: (route: string, index: number) => void;
  /** A step became visible. */
  readonly onStepChange?: (index: number) => void;
  /** "Concluir" on the last step, or "Pular tour" and Escape. */
  readonly onFinish: (outcome: ProductTourOutcome) => void;
  /** How long to wait for a step's target to appear before skipping it. */
  readonly targetTimeoutMs?: number;
}

type Direction = 1 | -1;

type View =
  | {
      readonly kind: "resolving";
      readonly index: number;
      readonly direction: Direction;
      /** The step on screen before, to fall back to when going back finds nothing. */
      readonly from: number | null;
    }
  | { readonly kind: "shown"; readonly index: number; readonly target: Element | null }
  /** Waiting for the step's page; a shell that survives the change resumes when it arrives. */
  | { readonly kind: "navigating"; readonly index: number; readonly direction: Direction };

/** Room around the target inside the spotlight. */
const SPOTLIGHT_PADDING_PX = 6;
const DEFAULT_TARGET_TIMEOUT_MS = 1500;

function prefersReducedMotion(): boolean {
  // jsdom has no `matchMedia`; without it, motion is not reduced.
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function boxOf(element: Element): Box {
  const rect = element.getBoundingClientRect();
  return {
    top: rect.top - SPOTLIGHT_PADDING_PX,
    left: rect.left - SPOTLIGHT_PADDING_PX,
    width: rect.width + SPOTLIGHT_PADDING_PX * 2,
    height: rect.height + SPOTLIGHT_PADDING_PX * 2,
  };
}

/** The height of the sticky app bar, published by the shell as `--app-header-h` (0 without it). */
function appHeaderHeight(): number {
  const value = Number.parseFloat(
    getComputedStyle(document.documentElement).getPropertyValue(APP_HEADER_HEIGHT_PROPERTY),
  );
  return Number.isFinite(value) ? value : 0;
}

/**
 * Scrolls `target` to the middle of the part of the viewport the sticky app bar leaves clear,
 * when it is under the bar or low on the screen. The bar's height goes in as the target's
 * `scroll-margin-top`, so the browser keeps it out from under the bar.
 */
function scrollIntoClearView(target: Element): void {
  const header = appHeaderHeight();
  const rect = target.getBoundingClientRect();
  if (rect.top >= header && rect.bottom <= window.innerHeight * 0.6) {
    return;
  }
  const style = target instanceof HTMLElement || target instanceof SVGElement ? target.style : null;
  const previous = style?.scrollMarginTop ?? "";
  if (style !== null) {
    style.scrollMarginTop = `${header}px`;
  }
  target.scrollIntoView({
    block: "center",
    inline: "nearest",
    behavior: prefersReducedMotion() ? "auto" : "smooth",
  });
  if (style !== null) {
    style.scrollMarginTop = previous;
  }
}

function isTypingInField(event: KeyboardEvent): boolean {
  const target = event.target;
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement
  );
}

function placementStyle(placement: CardPlacement | null): CSSProperties {
  if (placement?.mode === "anchored") {
    return { top: placement.top, left: placement.left };
  }
  // Measured once before the first placement, out of sight.
  return placement === null ? { visibility: "hidden" } : {};
}

/**
 * A first-run tour (spec 07, ticket 03): a modal `<dialog>` that spotlights the real element of
 * each step and explains it in a card beside it, with "Anterior", "Próximo" and "Pular tour" and
 * the progress ("3 de 7"). A step whose target is not on screen goes to its `route` first, or is
 * skipped: the spotlight is never empty. From 640 px down the card is a sheet at the bottom.
 * Escape skips the tour; focus moves to "Próximo" on each step and returns where it was.
 */
export function ProductTour({
  label,
  steps,
  startAt = 0,
  pathname,
  arrivedFor = null,
  onNavigate,
  onStepChange,
  onFinish,
  targetTimeoutMs = DEFAULT_TARGET_TIMEOUT_MS,
}: ProductTourProps) {
  const titleId = useId();
  const bodyId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<View>({
    kind: "resolving",
    index: startAt,
    direction: 1,
    from: null,
  });
  const [spotlight, setSpotlight] = useState<Box | null>(null);
  const [placement, setPlacement] = useState<CardPlacement | null>(null);
  const finishedRef = useRef(false);

  const finish = useCallback(
    (outcome: ProductTourOutcome): void => {
      if (finishedRef.current) {
        return;
      }
      finishedRef.current = true;
      onFinish(outcome);
    },
    [onFinish],
  );

  // The way back, captured during the first render, before the dialog takes the focus.
  const [focusPlan] = useState(() =>
    planFocusReturn(typeof document === "undefined" ? null : document.activeElement),
  );

  // Open as a modal: the page behind is inert while the tour talks about it. On close the focus
  // goes back to the opener or, when it is gone (the account menu closed, a step opened another
  // page), to its nearest `data-focus-return` container or `<main>`: never to `<body>`.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog !== null && !dialog.open) {
      dialog.showModal();
    }
    return () => {
      if (dialog?.open === true) {
        dialog.close();
      }
      returnFocus(focusPlan);
    };
  }, [focusPlan]);

  // Resolve the requested step: open its page, wait for its target, or skip it.
  useEffect(() => {
    if (view.kind === "navigating") {
      const route = steps[view.index]?.route;
      if (route === undefined || isOnRoute(pathname, route)) {
        setView({ kind: "resolving", index: view.index, direction: view.direction, from: null });
      }
      return;
    }
    if (view.kind !== "resolving") {
      return;
    }
    const { index, direction, from } = view;
    const skip = (): void => {
      setView({ kind: "resolving", index: index + direction, direction, from });
    };
    if (index >= steps.length) {
      finish("COMPLETED");
      return;
    }
    const step = steps[index];
    if (index < 0 || step === undefined) {
      // Nothing to show before: stay on the step that was on screen.
      setView({ kind: "resolving", index: from ?? 0, direction: 1, from: null });
      return;
    }
    if (step.route !== undefined && !isOnRoute(pathname, step.route)) {
      if (arrivedFor === index) {
        skip();
      } else {
        setView({ kind: "navigating", index, direction });
        onNavigate(step.route, index);
      }
      return;
    }
    const targets = step.targets;
    if (targets === undefined) {
      setView({ kind: "shown", index, target: null });
      return;
    }
    const found = findTourTarget(document, targets);
    if (found !== null) {
      setView({ kind: "shown", index, target: found });
      return;
    }
    // The page may still be rendering it: watch the DOM for a while before skipping.
    const observer = new MutationObserver(() => {
      const late = findTourTarget(document, targets);
      if (late !== null) {
        observer.disconnect();
        window.clearTimeout(timer);
        setView({ kind: "shown", index, target: late });
      }
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true });
    const timer = window.setTimeout(() => {
      observer.disconnect();
      skip();
    }, targetTimeoutMs);
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [view, steps, pathname, arrivedFor, onNavigate, finish, targetTimeoutMs]);

  const shownIndex = view.kind === "shown" ? view.index : null;
  const target = view.kind === "shown" ? view.target : null;

  useEffect(() => {
    if (shownIndex !== null) {
      onStepChange?.(shownIndex);
    }
  }, [shownIndex, onStepChange]);

  // "Próximo" (or "Concluir") takes the focus once the card is placed: while it is measured it is
  // under `visibility: hidden`, where `focus()` does nothing. Once per step, so a re-placement
  // (the page scrolled) never pulls the focus back from "Anterior" or "Pular tour".
  const focusedStepRef = useRef<number | null>(null);
  useEffect(() => {
    if (shownIndex === null || placement === null || focusedStepRef.current === shownIndex) {
      return;
    }
    focusedStepRef.current = shownIndex;
    cardRef.current
      ?.querySelector<HTMLButtonElement>("[data-tour-primary]")
      ?.focus({ preventScroll: true });
  }, [shownIndex, placement]);

  // Bring the target into view, then follow it while the page scrolls or resizes.
  useLayoutEffect(() => {
    if (shownIndex === null) {
      return;
    }
    const measure = (): void => {
      const box = target === null ? null : boxOf(target);
      setSpotlight(box);
      const card = cardRef.current;
      setPlacement(
        placeTourCard(
          box,
          { width: card?.offsetWidth ?? 0, height: card?.offsetHeight ?? 0 },
          // The dialog's own box: the viewport without the page's scrollbar, which it leaves out.
          {
            width: dialogRef.current?.clientWidth ?? window.innerWidth,
            height: dialogRef.current?.clientHeight ?? window.innerHeight,
          },
        ),
      );
    };
    if (target !== null) {
      scrollIntoClearView(target);
    }
    measure();
    let frame = 0;
    const schedule = (): void => {
      window.cancelAnimationFrame(frame);
      frame = window.requestAnimationFrame(measure);
    };
    window.addEventListener("resize", schedule);
    window.addEventListener("scroll", schedule, { capture: true, passive: true });
    const resizeObserver =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedule);
    if (target !== null) {
      resizeObserver?.observe(target);
    }
    return () => {
      window.cancelAnimationFrame(frame);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("scroll", schedule, { capture: true });
      resizeObserver?.disconnect();
    };
  }, [shownIndex, target]);

  const go = (direction: Direction): void => {
    if (shownIndex === null) {
      return;
    }
    // The card is replaced: hold the focus on the dialog until the next "Próximo" takes it,
    // never on <body>.
    dialogRef.current?.focus({ preventScroll: true });
    focusedStepRef.current = null;
    setPlacement(null);
    setView({ kind: "resolving", index: shownIndex + direction, direction, from: shownIndex });
  };

  const onCancel = (event: SyntheticEvent<HTMLDialogElement>): void => {
    // Escape: the tour ends as skipped (the dialog closes when the parent unmounts it).
    event.preventDefault();
    finish("DISMISSED");
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDialogElement>): void => {
    if (isTypingInField(event) || event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }
    if (event.key === "ArrowRight") {
      event.preventDefault();
      if (shownIndex === steps.length - 1) {
        finish("COMPLETED");
      } else {
        go(1);
      }
    } else if (event.key === "ArrowLeft") {
      event.preventDefault();
      go(-1);
    }
  };

  const step = shownIndex === null ? undefined : steps[shownIndex];
  const isLast = shownIndex === steps.length - 1;
  const progress = shownIndex === null ? "" : `${shownIndex + 1} de ${steps.length}`;

  return (
    <dialog
      ref={dialogRef}
      // Holds the focus between two steps only (never a tab stop), so it draws no ring.
      tabIndex={-1}
      className="ui-tour outline-none"
      aria-labelledby={step === undefined ? undefined : titleId}
      aria-label={step === undefined ? label : undefined}
      aria-describedby={step === undefined ? undefined : bodyId}
      onCancel={onCancel}
      onKeyDown={onKeyDown}
    >
      {spotlight === null ? (
        <div aria-hidden="true" className="ui-tour-scrim" />
      ) : (
        <div
          aria-hidden="true"
          data-testid="tour-spotlight"
          className="ui-tour-spotlight"
          style={spotlight}
        />
      )}
      {step !== undefined && shownIndex !== null && (
        <div
          key={step.id}
          ref={cardRef}
          data-placement={placement?.mode ?? "measuring"}
          className="ui-tour-card flex flex-col gap-3 rounded-lg border border-neutral-200 bg-white p-4 text-neutral-900 shadow-xl"
          style={placementStyle(placement)}
        >
          <div className="flex items-center gap-3">
            <p className="min-w-0 flex-1 truncate text-xs text-neutral-600">
              {label} <span aria-hidden="true">·</span>{" "}
              <span className="tabular-nums">{progress}</span>
            </p>
            <ol aria-hidden="true" className="flex shrink-0 gap-1">
              {steps.map((item, index) => (
                <li
                  key={item.id}
                  className={`h-1.5 rounded-full ${
                    index === shownIndex
                      ? "w-4 bg-primary-600"
                      : index < shownIndex
                        ? "w-1.5 bg-primary-300"
                        : "w-1.5 bg-neutral-200"
                  }`}
                />
              ))}
            </ol>
          </div>
          {step.media !== undefined && <div aria-hidden="true">{step.media}</div>}
          <div className="flex flex-col gap-1">
            <h2 id={titleId} className="text-lg font-semibold text-neutral-900">
              {step.title}
            </h2>
            <p id={bodyId} className="text-sm text-neutral-700">
              {tourStepBody(step, target)}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <Button
              variant="ghost"
              onClick={() => {
                finish("DISMISSED");
              }}
            >
              Pular tour
            </Button>
            <div className="ml-auto flex items-center gap-2">
              {shownIndex > 0 && (
                <Button
                  onClick={() => {
                    go(-1);
                  }}
                >
                  Anterior
                </Button>
              )}
              <Button
                data-tour-primary
                variant="primary"
                onClick={() => {
                  if (isLast) {
                    finish("COMPLETED");
                  } else {
                    go(1);
                  }
                }}
              >
                {isLast ? "Concluir" : "Próximo"}
              </Button>
            </div>
          </div>
        </div>
      )}
      <p className="sr-only" aria-live="polite">
        {step === undefined ? "" : `${progress}. ${step.title}`}
      </p>
    </dialog>
  );
}
