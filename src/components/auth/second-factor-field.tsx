"use client";

import type { Ref } from "react";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";

export interface SecondFactorValue {
  /** `totp`: 6-digit code from the authenticator app; `recovery`: a single-use recovery code. */
  readonly kind: "totp" | "recovery";
  readonly code: string;
}

export const EMPTY_SECOND_FACTOR: SecondFactorValue = { kind: "totp", code: "" };

/** Login request fields for the chosen second factor. */
export function secondFactorPayload(
  value: SecondFactorValue,
): { readonly totpCode: string } | { readonly recoveryCode: string } {
  return value.kind === "totp"
    ? { totpCode: value.code.trim() }
    : { recoveryCode: value.code.trim() };
}

export function isSecondFactorComplete(value: SecondFactorValue): boolean {
  return value.kind === "totp" ? /^\d{6}$/.test(value.code.trim()) : value.code.trim().length >= 16;
}

/**
 * What the field keeps of a keystroke or a paste: digits for the authenticator code; letters,
 * digits and the dashes printed between groups for a recovery code.
 */
function acceptedCharacters(kind: SecondFactorValue["kind"], typed: string): string {
  return kind === "totp" ? typed.replace(/\D/g, "") : typed.replace(/[^A-Za-z0-9-]/g, "");
}

interface SecondFactorFieldProps {
  readonly value: SecondFactorValue;
  readonly onChange: (value: SecondFactorValue) => void;
  readonly disabled?: boolean;
  /** The code input, for a form that returns focus to it after a rejected or missing code. */
  readonly inputRef?: Ref<HTMLInputElement>;
}

/**
 * Code field for the second login step: one input (never one box per digit, which breaks
 * autofill and pasting) and a switch to a recovery code for a lost phone.
 */
export function SecondFactorField({
  value,
  onChange,
  disabled = false,
  inputRef,
}: SecondFactorFieldProps) {
  const isTotp = value.kind === "totp";

  return (
    <div className="flex flex-col gap-2 rounded-lg border border-neutral-200 bg-neutral-50 p-3">
      <Field
        label={isTotp ? "Código de verificação" : "Código de recuperação"}
        hint={
          isTotp
            ? "Abra o aplicativo autenticador e digite o código de 6 dígitos."
            : "Digite um dos códigos de recuperação que você guardou. Cada código vale uma única vez."
        }
      >
        {(control) => (
          <input
            {...control}
            key={value.kind}
            ref={inputRef}
            className={`${control.className} font-mono text-base tracking-[0.2em]`}
            data-autofocus
            autoFocus
            name={isTotp ? "totp" : "recovery-code"}
            type="text"
            {...(isTotp
              ? {
                  inputMode: "numeric",
                  autoComplete: "one-time-code",
                  pattern: "\\d{6}",
                  maxLength: 6,
                }
              : { autoComplete: "off", autoCapitalize: "characters", maxLength: 24 })}
            spellCheck={false}
            required
            disabled={disabled}
            value={value.code}
            onChange={(event) => {
              onChange({
                kind: value.kind,
                code: acceptedCharacters(value.kind, event.target.value),
              });
            }}
          />
        )}
      </Field>
      <div>
        <Button
          variant="ghost"
          size="sm"
          disabled={disabled}
          onClick={() => {
            onChange({ kind: isTotp ? "recovery" : "totp", code: "" });
          }}
        >
          {isTotp ? "Usar um código de recuperação" : "Usar o aplicativo autenticador"}
        </Button>
      </div>
    </div>
  );
}
