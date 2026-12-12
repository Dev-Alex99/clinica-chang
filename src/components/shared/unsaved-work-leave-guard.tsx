"use client";

import { useEffect, useRef } from "react";
import { useConfirm } from "@/components/ui/use-confirm";
import type { ConfirmRequest } from "@/components/ui/use-confirm";
import { hasUnsavedWork } from "@/lib/client/unsaved-changes";

const LEAVE_REQUEST: ConfirmRequest = {
  title: "Sair desta página?",
  message: "Há alterações ainda não salvas que serão perdidas.",
  confirmLabel: "Sair sem salvar",
  cancelLabel: "Continuar na página",
  tone: "danger",
};

/**
 * Asks in the app before a link leaves the page while any registered work is unsaved (a draft,
 * a document not yet issued). Closing the tab or reloading still gets the browser's own
 * `beforeunload` prompt, the only one a page cannot replace.
 */
export function UnsavedWorkLeaveGuard() {
  const { confirm, confirmDialog } = useConfirm();
  // A link the user already chose to follow, replayed on its own element.
  const confirmedLinkRef = useRef<HTMLAnchorElement | null>(null);

  useEffect(() => {
    // Capture on `window` so it runs before the router's own link handler.
    function handleLinkClick(event: MouseEvent): void {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) {
        return;
      }
      const anchor = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (
        !(anchor instanceof HTMLAnchorElement) ||
        anchor.target === "_blank" ||
        anchor.hasAttribute("download") ||
        anchor.origin !== window.location.origin ||
        anchor.pathname === window.location.pathname
      ) {
        return;
      }
      if (confirmedLinkRef.current === anchor) {
        confirmedLinkRef.current = null;
        return;
      }
      if (!hasUnsavedWork()) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      void confirm(LEAVE_REQUEST).then((confirmed) => {
        if (confirmed && anchor.isConnected) {
          confirmedLinkRef.current = anchor;
          anchor.click();
        }
      });
    }

    window.addEventListener("click", handleLinkClick, true);
    return () => {
      window.removeEventListener("click", handleLinkClick, true);
    };
  }, [confirm]);

  return confirmDialog;
}
