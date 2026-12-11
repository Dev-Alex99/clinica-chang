"use client";

import { ModalDialog } from "@/components/shared/modal-dialog";
import type { CopyForwardSectionKey } from "@/lib/clinical/copy-forward";
import { CopiedSectionsWarning } from "./copied-sections-warning";

export interface SignConfirmModalProps {
  readonly isSigning: boolean;
  /** Sections copied from the last consultation and not edited since: a warning, never a block. */
  readonly uneditedCopiedSections?: readonly CopyForwardSectionKey[];
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

/** CFM immutability confirmation shown before a prontuário is signed. */
export function SignConfirmModal({
  isSigning,
  uneditedCopiedSections = [],
  onCancel,
  onConfirm,
}: SignConfirmModalProps) {
  return (
    <ModalDialog
      labelledBy="sign-confirm-title"
      busy={isSigning}
      onClose={onCancel}
      className="max-w-md rounded-2xl border-neutral-200 p-6"
    >
      <h2 id="sign-confirm-title" className="text-lg font-bold text-neutral-900">
        Confirmar Assinatura do Prontuário
      </h2>
      <p className="mt-2 text-sm text-neutral-900/85">
        Após a assinatura, este prontuário torna-se <strong>definitivo</strong> e não poderá mais
        ser editado ou excluído.
      </p>
      <p className="mt-2 text-xs text-neutral-600">
        Qualquer correção ou complementação futura poderá ser registrada como um{" "}
        <strong>Adendo</strong>.
      </p>
      {uneditedCopiedSections.length > 0 && (
        <div className="mt-3">
          <CopiedSectionsWarning sections={uneditedCopiedSections} />
        </div>
      )}

      <div className="mt-5 flex justify-end gap-2.5">
        <button
          type="button"
          data-autofocus
          disabled={isSigning}
          onClick={onCancel}
          className="rounded-xl border border-neutral-300 bg-white px-4 py-2 text-sm font-semibold text-neutral-900 hover:bg-neutral-50 disabled:opacity-60"
        >
          Revisar Rascunho
        </button>
        <button
          type="button"
          disabled={isSigning}
          onClick={onConfirm}
          className="rounded-xl bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-60"
        >
          {isSigning ? "Assinando..." : "Confirmar e Assinar"}
        </button>
      </div>
    </ModalDialog>
  );
}
