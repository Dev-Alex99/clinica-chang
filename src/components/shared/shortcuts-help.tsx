"use client";

import { useState } from "react";
import { isShortcutBound } from "@/lib/client/shortcuts/bound-shortcuts";
import { SHORTCUT_CONTEXT_LABELS, SHORTCUTS } from "@/lib/client/shortcuts/shortcut-map";
import { useShortcuts } from "@/lib/client/shortcuts/use-shortcuts";
import { ModalDialog } from "./modal-dialog";

const TITLE_ID = "shortcuts-help-title";

/** The "Atalhos do teclado" dialog (`?`): the shortcuts of the map that the current screen binds. */
export function ShortcutsHelp() {
  const [isOpen, setIsOpen] = useState(false);
  useShortcuts("GLOBAL", { help: () => setIsOpen(true) }, { ownDialog: "help" });

  if (!isOpen) {
    return null;
  }
  return (
    <ModalDialog
      labelledBy={TITLE_ID}
      onClose={() => setIsOpen(false)}
      dismissOnBackdrop
      className="max-w-xl rounded-2xl border-neutral-200 p-5"
    >
      <div data-shortcuts-dialog="help">
        <div className="mb-3 flex items-center justify-between gap-3">
          <h2 id={TITLE_ID} className="text-base font-bold text-neutral-900">
            Atalhos do teclado
          </h2>
          <button
            type="button"
            data-autofocus
            onClick={() => setIsOpen(false)}
            className="min-h-10 rounded-lg border border-neutral-200 px-3 text-sm font-semibold text-neutral-900 hover:bg-primary-50"
          >
            Fechar
          </button>
        </div>
        <p className="mb-3 text-xs text-neutral-900/70">No macOS, use Cmd no lugar de Ctrl.</p>
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="border-b border-neutral-200 text-xs uppercase tracking-wide text-primary-700">
              <th scope="col" className="py-1.5 pr-3">
                Atalho
              </th>
              <th scope="col" className="py-1.5 pr-3">
                Ação
              </th>
              <th scope="col" className="py-1.5">
                Onde
              </th>
            </tr>
          </thead>
          <tbody>
            {SHORTCUTS.filter((shortcut) => isShortcutBound(shortcut.id)).map((shortcut) => (
              <tr key={shortcut.id} className="border-b border-neutral-100 last:border-0">
                <td className="py-1.5 pr-3">
                  <kbd className="whitespace-nowrap rounded border border-neutral-200 bg-neutral-50 px-1.5 py-0.5 font-mono text-xs">
                    {shortcut.keys}
                  </kbd>
                </td>
                <td className="py-1.5 pr-3">{shortcut.description}</td>
                <td className="py-1.5 text-xs text-neutral-900/70">
                  {SHORTCUT_CONTEXT_LABELS[shortcut.context]}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </ModalDialog>
  );
}
