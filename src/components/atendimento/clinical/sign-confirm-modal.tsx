"use client";

import { ModalDialog } from "@/components/shared/modal-dialog";
import { COPY_FORWARD_SECTION_LABELS } from "@/lib/clinical/copy-forward";
import type { CopyForwardSectionKey } from "@/lib/clinical/copy-forward";

export interface SignConfirmModalProps {
  readonly isSigning: boolean;
  /** The doctor chose "Assinar e finalizar": the encounter is finished right after signing. */
  readonly finishAfterSign: boolean;
  /** Sections copied from the last consultation and not edited since: a warning, never a block. */
  readonly uneditedCopiedSections?: readonly CopyForwardSectionKey[];
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

/** CFM immutability confirmation shown before a prontuário is signed. */
export function SignConfirmModal({
  isSigning,
  finishAfterSign,
  uneditedCopiedSections = [],
  onCancel,
  onConfirm,
}: SignConfirmModalProps) {
  const confirmLabel = finishAfterSign ? "Assinar e finalizar" : "Confirmar e Assinar";
  return (
    <ModalDialog
      labelledBy="sign-confirm-title"
      busy={isSigning}
      onClose={onCancel}
      className="max-w-md rounded-2xl border-[#C3E7EC] p-6"
    >
      <h2 id="sign-confirm-title" className="text-lg font-bold text-[#263547]">
        Confirmar Assinatura do Prontuário
      </h2>
      <p className="mt-2 text-sm text-[#263547]/85">
        Após a assinatura, este prontuário torna-se <strong>definitivo</strong> e não poderá mais
        ser editado ou excluído.
      </p>
      <p className="mt-2 text-xs text-slate-600">
        Qualquer correção ou complementação futura poderá ser registrada como um{" "}
        <strong>Adendo</strong>.
      </p>
      {uneditedCopiedSections.length > 0 && (
        <div
          role="note"
          aria-labelledby="sign-confirm-copied-title"
          className="mt-3 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900"
        >
          <p id="sign-confirm-copied-title" className="font-semibold">
            Seções copiadas da última consulta sem revisão
          </p>
          <ul className="mt-1 list-disc pl-4">
            {uneditedCopiedSections.map((key) => (
              <li key={key}>{COPY_FORWARD_SECTION_LABELS[key]}</li>
            ))}
          </ul>
        </div>
      )}

      <div className="mt-5 flex justify-end gap-2.5">
        <button
          type="button"
          data-autofocus
          disabled={isSigning}
          onClick={onCancel}
          className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-[#263547] hover:bg-slate-50 disabled:opacity-60"
        >
          Revisar Rascunho
        </button>
        <button
          type="button"
          disabled={isSigning}
          onClick={onConfirm}
          className="rounded-xl bg-[#1E7A84] px-4 py-2 text-sm font-semibold text-white hover:bg-[#17626A] disabled:opacity-60"
        >
          {isSigning ? "Assinando..." : confirmLabel}
        </button>
      </div>
    </ModalDialog>
  );
}
