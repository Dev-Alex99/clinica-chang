"use client";

import { useEffect, useRef } from "react";
import { useConfirm } from "@/components/ui/use-confirm";
import type { ConfirmRequest } from "@/components/ui/use-confirm";
import {
  canFlushUnsavedWork,
  flushUnsavedWork,
  hasUnsavedWork,
} from "@/lib/client/unsaved-changes";

/** Work that only the user can save (a document not yet issued): leaving loses it. */
const LEAVE_REQUEST: ConfirmRequest = {
  title: "Sair desta página?",
  message: "Há alterações ainda não salvas que serão perdidas.",
  confirmLabel: "Sair sem salvar",
  cancelLabel: "Continuar na página",
  tone: "danger",
};

/** Only a draft is unsaved: it can be saved on the way out. */
const SAVE_AND_LEAVE_REQUEST: ConfirmRequest = {
  title: "Sair desta página?",
  message: "As últimas alterações do rascunho ainda não foram salvas.",
  confirmLabel: "Salvar rascunho e sair",
  cancelLabel: "Continuar na página",
  tone: "primary",
};

const SAVE_FAILED_REQUEST: ConfirmRequest = {
  title: "Não foi possível salvar o rascunho",
  message: "Se sair agora, as alterações ainda não salvas serão perdidas.",
  confirmLabel: "Sair sem salvar",
  cancelLabel: "Continuar na página",
  tone: "danger",
};

/**
 * Asks in the app before a link leaves the page while any registered work is unsaved (a draft,
 * a document not yet issued). When only a draft is unsaved it offers to save it and leave, and
 * says the changes would be lost only if that save fails. Closing the tab or reloading still gets
 * the browser's own `beforeunload` prompt, the only one a page cannot replace.
 */
export function UnsavedWorkLeaveGuard() {
  const { confirm, confirmDialog } = useConfirm();
  // A link the user already chose to follow, replayed on its own element.
  const confirmedLinkRef = useRef<HTMLAnchorElement | null>(null);

  useEffect(() => {
    async function askToLeave(): Promise<boolean> {
      if (!canFlushUnsavedWork()) {
        return confirm(LEAVE_REQUEST);
      }
      if (!(await confirm(SAVE_AND_LEAVE_REQUEST))) {
        return false;
      }
      const saved = await flushUnsavedWork().catch(() => false);
      return saved || confirm(SAVE_FAILED_REQUEST);
    }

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
      void askToLeave().then((leave) => {
        if (leave && anchor.isConnected) {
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
