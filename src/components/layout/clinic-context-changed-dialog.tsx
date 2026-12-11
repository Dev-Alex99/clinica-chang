"use client";

import { useId, useSyncExternalStore } from "react";
import { ModalDialog } from "@/components/shared/modal-dialog";
import {
  getClinicContextChangedSnapshot,
  subscribeClinicContext,
} from "@/lib/client/clinic-context";

interface ClinicContextChangedDialogProps {
  /** Reloads the page so it renders in the session's current clinic. */
  readonly onReload: () => void;
}

/**
 * Shown when a request from this tab was refused because the session now works in another
 * clinic (changed in another tab) or has no clinic at all. The request wrote nothing.
 */
export function ClinicContextChangedDialog({ onReload }: ClinicContextChangedDialogProps) {
  const changed = useSyncExternalStore(
    subscribeClinicContext,
    getClinicContextChangedSnapshot,
    () => false,
  );
  const titleId = useId();
  if (!changed) {
    return null;
  }

  return (
    <ModalDialog
      labelledBy={titleId}
      busy
      onClose={() => {}}
      className="max-w-sm rounded-2xl border-[#C3E7EC] p-6"
    >
      <h2 id={titleId} className="text-lg font-bold text-[#263547]">
        A clínica ativa mudou
      </h2>
      <p className="mt-1 text-sm text-[#263547]/85">
        Esta aba foi aberta em outra clínica. Nada foi salvo. Recarregue a página para continuar na
        clínica ativa da sua sessão.
      </p>
      <div className="mt-4 flex justify-end">
        <button
          type="button"
          data-autofocus
          onClick={onReload}
          className="min-h-10 rounded-lg bg-[#263547] px-4 py-2 text-sm font-semibold text-white hover:bg-[#1B2735] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] focus-visible:ring-offset-2"
        >
          Recarregar página
        </button>
      </div>
    </ModalDialog>
  );
}
