"use client";

import { useId, useSyncExternalStore } from "react";
import { ModalDialog } from "@/components/shared/modal-dialog";
import { Button } from "@/components/ui/button";
import { RotateCcwIcon } from "@/components/ui/icons";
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
      className="max-w-md rounded-lg border-neutral-200 p-0"
    >
      <div className="px-5 py-4">
        <h2 id={titleId} className="text-lg font-semibold text-neutral-900">
          A clínica ativa mudou
        </h2>
        <p className="mt-1 text-sm text-neutral-700">
          Esta aba foi aberta em outra clínica. Nada foi salvo. Recarregue a página para continuar
          na clínica ativa da sua sessão.
        </p>
      </div>
      <div className="flex justify-end border-t border-neutral-200 px-5 py-3">
        <Button variant="primary" icon={<RotateCcwIcon />} data-autofocus onClick={onReload}>
          Recarregar página
        </Button>
      </div>
    </ModalDialog>
  );
}
