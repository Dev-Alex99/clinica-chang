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

// Vitest globals are off, so Testing Library cannot register its own cleanup hook.
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});
