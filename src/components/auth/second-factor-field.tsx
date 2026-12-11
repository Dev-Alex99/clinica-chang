"use client";

import { useId } from "react";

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

const INPUT_CLASS =
  "mt-1 block min-h-10 w-full rounded-lg border border-neutral-300 bg-white px-3.5 py-2 font-mono text-base tracking-[0.2em] text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/25";

interface SecondFactorFieldProps {
  readonly value: SecondFactorValue;
  readonly onChange: (value: SecondFactorValue) => void;
  readonly disabled?: boolean;
}

/**
 * Code field for the second login step: one input (never one box per digit, which breaks
 * autofill and pasting) and a switch to a recovery code for a lost phone.
 */
export function SecondFactorField({ value, onChange, disabled = false }: SecondFactorFieldProps) {
  const hintId = useId();
  const isTotp = value.kind === "totp";

  return (
    <div className="rounded-lg border border-neutral-200 bg-neutral-50 p-3">
      <label className="block text-sm font-semibold text-neutral-900">
        {isTotp ? "Código de verificação" : "Código de recuperação"}
        <span id={hintId} className="mt-0.5 block text-xs font-normal text-neutral-600">
          {isTotp
            ? "Abra o aplicativo autenticador e digite o código de 6 dígitos."
            : "Digite um dos códigos de recuperação que você guardou. Cada código vale uma única vez."}
        </span>
        <input
          key={value.kind}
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
          aria-describedby={hintId}
          value={value.code}
          onChange={(event) => {
            onChange({ kind: value.kind, code: event.target.value });
          }}
          className={INPUT_CLASS}
        />
      </label>
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          onChange({ kind: isTotp ? "recovery" : "totp", code: "" });
        }}
        className="mt-2 text-sm font-semibold text-primary-700 underline-offset-2 hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600"
      >
        {isTotp ? "Usar um código de recuperação" : "Usar o aplicativo autenticador"}
      </button>
    </div>
  );
}
