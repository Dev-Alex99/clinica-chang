"use client";

import { CONSENT_SIGNER_ROLES, type ConsentSignerRole } from "@/db/schema/enums";

const SIGNER_ROLE_OPTIONS: Readonly<
  Record<ConsentSignerRole, { readonly label: string; readonly hint: string }>
> = {
  PATIENT: {
    label: "Sou o(a) paciente",
    hint: "Maiores de 18 anos assinando o próprio termo.",
  },
  LEGAL_GUARDIAN: {
    label: "Sou o(a) responsável legal",
    hint: "Obrigatório para pacientes menores de 18 anos.",
  },
};

export interface ConsentSignerRoleFieldProps {
  readonly value: ConsentSignerRole | null;
  readonly onChange: (role: ConsentSignerRole) => void;
  readonly disabled: boolean;
}

/** "Quem está assinando?" choice of the public TCLE page: the patient or the legal guardian. */
export function ConsentSignerRoleField({ value, onChange, disabled }: ConsentSignerRoleFieldProps) {
  return (
    <fieldset>
      <legend className="block text-sm font-semibold text-neutral-900">Quem está assinando?</legend>
      <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
        {CONSENT_SIGNER_ROLES.map((role) => {
          const option = SIGNER_ROLE_OPTIONS[role];
          const inputId = `signer-role-${role.toLowerCase()}`;
          return (
            <label
              key={role}
              htmlFor={inputId}
              className="flex min-h-[48px] cursor-pointer items-start gap-3 rounded-xl border border-neutral-200 bg-white p-3.5 transition-colors hover:bg-primary-50/60 has-[:checked]:border-primary-600 has-[:checked]:bg-primary-50/60"
            >
              <input
                id={inputId}
                type="radio"
                name="signerRole"
                value={role}
                checked={value === role}
                onChange={() => {
                  onChange(role);
                }}
                disabled={disabled}
                aria-labelledby={`${inputId}-label`}
                aria-describedby={`${inputId}-hint`}
                className="mt-0.5 h-5 w-5 shrink-0 accent-primary-600"
              />
              <span>
                <span
                  id={`${inputId}-label`}
                  className="block text-sm font-semibold text-neutral-900"
                >
                  {option.label}
                </span>
                <span id={`${inputId}-hint`} className="block text-xs text-neutral-600">
                  {option.hint}
                </span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}
