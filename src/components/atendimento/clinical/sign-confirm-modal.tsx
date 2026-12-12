"use client";

import { Button } from "@/components/ui/button";
import { DialogFrame } from "@/components/ui/dialog-frame";
import type { CopyForwardSectionKey } from "@/lib/clinical/copy-forward";
import { CopiedSectionsWarning } from "./copied-sections-warning";

export interface SignConfirmModalProps {
  readonly isSigning: boolean;
  /** Sections copied from the last consultation and not edited since: a warning, never a block. */
  readonly uneditedCopiedSections?: readonly CopyForwardSectionKey[];
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

/** CFM immutability confirmation shown before a prontuário is signed; the focus starts on "Revisar rascunho". */
export function SignConfirmModal({
  isSigning,
  uneditedCopiedSections = [],
  onCancel,
  onConfirm,
}: SignConfirmModalProps) {
  return (
    <DialogFrame
      title="Assinar o prontuário?"
      size="sm"
      busy={isSigning}
      onClose={onCancel}
      actions={
        <>
          <Button data-autofocus disabled={isSigning} onClick={onCancel}>
            Revisar rascunho
          </Button>
          <Button variant="primary" loading={isSigning} onClick={onConfirm}>
            Confirmar e assinar
          </Button>
        </>
      }
    >
      <p className="text-sm text-neutral-800">
        Após a assinatura, este prontuário torna-se <strong>definitivo</strong> e não poderá mais
        ser editado ou excluído.
      </p>
      <p className="mt-2 text-sm text-neutral-600">
        Qualquer correção ou complementação futura poderá ser registrada como um{" "}
        <strong>adendo</strong>.
      </p>
      {uneditedCopiedSections.length > 0 && (
        <div className="mt-3">
          <CopiedSectionsWarning sections={uneditedCopiedSections} />
        </div>
      )}
    </DialogFrame>
  );
}
