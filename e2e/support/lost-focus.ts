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

  function openDialogsIn(node: Node): Element[] {
    if (!(node instanceof Element)) {
      return [];
    }
    const self = node.matches("dialog[open]") ? [node] : [];
    return [...self, ...Array.from(node.querySelectorAll("dialog[open]"))];
  }

  /** The route each open dialog opened on. */
  const openedOn = new WeakMap<Element, string>();

  interface ClosedDialog {
    readonly name: string;
    readonly path: string | undefined;
  }

  /** Dialogs that were open and closed (or left the page open); closed ones are no news. */
  function closedDialogs(records: readonly MutationRecord[]): ClosedDialog[] {
    const closed: ClosedDialog[] = [];
    const close = (dialog: Element): void => {
      closed.push({ name: dialogName(dialog), path: openedOn.get(dialog) });
    };
    for (const record of records) {
      const target = record.target;
      if (record.type === "attributes") {
        if (!(target instanceof HTMLDialogElement)) {
          continue;
        }
        if (target.hasAttribute("open")) {
          openedOn.set(target, window.location.pathname);
        } else if (record.oldValue !== null) {
          close(target);
        }
        continue;
      }
      for (const node of Array.from(record.addedNodes)) {
        for (const dialog of openDialogsIn(node)) {
          openedOn.set(dialog, window.location.pathname);
        }
      }
      Array.from(record.removedNodes).flatMap(openDialogsIn).forEach(close);
    }
    return closed;
  }

  const observer = new MutationObserver((records) => {
    // A dialog that closed because the route changed (a sign-out, a redirect) leaves the focus
    // to the new page: only dialogs closed on the route they opened on count.
    const onSameRoute = (dialog: ClosedDialog): boolean => dialog.path === window.location.pathname;
    const closed = closedDialogs(records).filter(onSameRoute);
    if (closed.length === 0) {
      return;
    }
    window.setTimeout(() => {
      const lost = document.activeElement === null || document.activeElement === document.body;
      const stillOpen = document.querySelector("dialog[open]") !== null;
      if (lost && !stillOpen && closed.every(onSameRoute)) {
        window.__reportLostFocus?.(closed.map((dialog) => dialog.name).join(", "));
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
