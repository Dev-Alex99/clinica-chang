import { cleanup } from "@testing-library/react";
import { afterEach, vi } from "vitest";

/*
 * jsdom has no layout engine and no top layer, so it omits a few browser APIs the UI calls.
 * These stand-ins keep the observable DOM contract (the `open` attribute and the `close`
 * event of `<dialog>`) and nothing more: focus trapping, Escape-to-cancel and scrolling are
 * not emulated. Behaviour that depends on them belongs in the E2E suite.
 */
if (typeof Element.prototype.scrollIntoView !== "function") {
  Element.prototype.scrollIntoView = function scrollIntoView(): void {
    // No layout in jsdom: nothing to scroll.
  };
}

if (typeof HTMLDialogElement.prototype.showModal !== "function") {
  HTMLDialogElement.prototype.show = function show(this: HTMLDialogElement): void {
    this.open = true;
  };
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement): void {
    this.open = true;
  };
  HTMLDialogElement.prototype.close = function close(
    this: HTMLDialogElement,
    returnValue?: string,
  ): void {
    if (!this.open) {
      return;
    }
    if (returnValue !== undefined) {
      this.returnValue = returnValue;
    }
    this.open = false;
    this.dispatchEvent(new Event("close"));
  };
}

/*
 * Popover API stand-in: `showPopover`/`hidePopover`/`togglePopover` keep an open state and fire
 * the `toggle` event (with `newState`/`oldState`) the browser fires, and a click on a
 * `popovertarget` button toggles its popover, as the native invoker does. Top layer, light
 * dismiss and Escape are not emulated. jsdom has no Popover API of its own.
 */
if (typeof HTMLElement.prototype.showPopover !== "function") {
  const openPopovers = new WeakSet<HTMLElement>();
  const setPopoverOpen = (element: HTMLElement, open: boolean): void => {
    if (openPopovers.has(element) === open) {
      return;
    }
    // jsdom's UA sheet hides `[popover]:not(:popover-open)`, and `:popover-open` never matches
    // there, so an open popover is shown with an inline display to stay rendered and focusable.
    if (open) {
      openPopovers.add(element);
      element.style.setProperty("display", "block");
    } else {
      openPopovers.delete(element);
      element.style.removeProperty("display");
    }
    const toggle = Object.assign(new Event("toggle"), {
      newState: open ? "open" : "closed",
      oldState: open ? "closed" : "open",
    });
    element.dispatchEvent(toggle);
  };
  HTMLElement.prototype.showPopover = function showPopover(this: HTMLElement): void {
    setPopoverOpen(this, true);
  };
  HTMLElement.prototype.hidePopover = function hidePopover(this: HTMLElement): void {
    setPopoverOpen(this, false);
  };
  HTMLElement.prototype.togglePopover = function togglePopover(
    this: HTMLElement,
    force?: boolean | { force?: boolean },
  ): boolean {
    const wanted = typeof force === "boolean" ? force : force?.force;
    const open = wanted ?? !openPopovers.has(this);
    setPopoverOpen(this, open);
    return open;
  };
  document.addEventListener("click", (event) => {
    const invoker =
      event.target instanceof Element ? event.target.closest("[popovertarget]") : null;
    const targetId = invoker?.getAttribute("popovertarget");
    if (event.defaultPrevented || targetId === null || targetId === undefined) {
      return;
    }
    document.getElementById(targetId)?.togglePopover();
  });
}

// Vitest globals are off, so Testing Library cannot register its own cleanup hook.
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
