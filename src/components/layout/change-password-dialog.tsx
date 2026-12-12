"use client";

import { useId } from "react";
import { ChangePasswordFields, useChangePassword } from "@/components/auth/change-password-form";
import { Button } from "@/components/ui/button";
import { DialogFrame } from "@/components/ui/dialog-frame";
import { InlineAlert } from "@/components/ui/inline-alert";

interface ChangePasswordDialogProps {
  readonly onClose: () => void;
}

/** "Alterar senha" from the account menu: the user's own initiative, never a forced change. */
export function ChangePasswordDialog({ onClose }: ChangePasswordDialogProps) {
  const formId = useId();
  const state = useChangePassword();

  return (
    <DialogFrame
      title="Alterar senha"
      size="sm"
      onClose={onClose}
      busy={state.isSubmitting}
      actions={
        state.isDone ? (
          <Button variant="primary" data-autofocus onClick={onClose}>
            Fechar
          </Button>
        ) : (
          <>
            <Button data-dialog-dismiss disabled={state.isSubmitting} onClick={onClose}>
              Cancelar
            </Button>
            <Button type="submit" form={formId} variant="primary" loading={state.isSubmitting}>
              Salvar nova senha
            </Button>
          </>
        )
      }
    >
      {state.isDone ? (
        <InlineAlert tone="success">Senha alterada com sucesso.</InlineAlert>
      ) : (
        <ChangePasswordFields formId={formId} state={state} />
      )}
    </DialogFrame>
  );
}
