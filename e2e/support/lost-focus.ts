/** The binding the page calls when a dialog closed and left the focus on `<body>`. */
export const LOST_FOCUS_BINDING = "__reportLostFocus";

declare global {
  interface Window {
    __reportLostFocus?: (dialogName: string) => void;
  }
}

/**
 * Runs in every page of a watched context (`addInitScript`): when a `<dialog>` leaves the page
 * or closes, it waits for the app's focus return (a passive effect) and reports the dialog if the
 * focus then sits on `<body>`, where a keyboard user loses their place. A dialog closing because
 * the route changed is not reported: the new page owns the focus.
 */
export function watchLostFocus(): void {
  const SETTLE_MS = 150;

  /** Read inside the dialog: by the time this runs the dialog may have left the page. */
  function dialogName(dialog: Element): string {
    const labelId = dialog.getAttribute("aria-labelledby");
    const label = labelId === null ? null : dialog.querySelector(`[id="${CSS.escape(labelId)}"]`);
    return (label?.textContent ?? dialog.getAttribute("aria-label") ?? "").trim();
  }

  /** Dialogs that were open and closed (or left the page open); closed ones are no news. */
  function closedDialogs(records: readonly MutationRecord[]): string[] {
    const names: string[] = [];
    for (const record of records) {
      if (record.type === "attributes") {
        const target = record.target;
        if (
          target instanceof HTMLDialogElement &&
          record.oldValue !== null &&
          !target.hasAttribute("open")
        ) {
          names.push(dialogName(target));
        }
        continue;
      }
      for (const node of Array.from(record.removedNodes)) {
        if (!(node instanceof Element)) {
          continue;
        }
        const dialogs = node.matches("dialog[open]")
          ? [node]
          : Array.from(node.querySelectorAll("dialog[open]"));
        names.push(...dialogs.map(dialogName));
      }
    }
    return names;
  }

  const observer = new MutationObserver((records) => {
    const names = closedDialogs(records);
    if (names.length === 0) {
      return;
    }
    const path = window.location.pathname;
    window.setTimeout(() => {
      const lost = document.activeElement === null || document.activeElement === document.body;
      const stillOpen = document.querySelector("dialog[open]") !== null;
      if (lost && !stillOpen && window.location.pathname === path) {
        window.__reportLostFocus?.(names.join(", "));
      }
    }, SETTLE_MS);
  });
  observer.observe(document, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["open"],
    attributeOldValue: true,
  });
}
