"use client";

import { useState } from "react";
import { z } from "zod";
import { BIOLOGICAL_SEXES } from "@/db/schema/enums";
import type { BiologicalSex } from "@/db/schema/enums";
import { DateField } from "@/components/ui/date-field";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { InlineAlert } from "@/components/ui/inline-alert";
import { apiFetch } from "@/lib/client/api-fetch";
import { stripNonDigits } from "@/lib/validators/br";
import { BIOLOGICAL_SEX_LABELS, getTodayBahiaIso, parseApiError } from "./types";

const createdPatientSchema = z.object({
  data: z.object({
    id: z.string(),
    fullName: z.string(),
    socialName: z.string().nullable().optional(),
  }),
});

interface QuickPatientDraft {
  readonly fullName: string;
  readonly cpf: string;
  readonly birthDate: string;
  readonly biologicalSex: BiologicalSex;
  readonly phone: string;
  readonly motherName: string;
  readonly guardianName: string;
  readonly guardianRelationship: string;
}

const EMPTY_DRAFT: QuickPatientDraft = {
  fullName: "",
  cpf: "",
  birthDate: "",
  biologicalSex: "FEMALE",
  phone: "",
  motherName: "",
  guardianName: "",
  guardianRelationship: "",
};

export function isMinorOn(birthDateIso: string, todayIso: string): boolean {
  const [by, bm, bd] = birthDateIso.split("-").map(Number);
  const [ty, tm, td] = todayIso.split("-").map(Number);
  if (
    by === undefined ||
    bm === undefined ||
    bd === undefined ||
    ty === undefined ||
    tm === undefined ||
    td === undefined ||
    Number.isNaN(by + bm + bd + ty + tm + td)
  ) {
    return false;
  }
  const hadBirthday = tm > bm || (tm === bm && td >= bd);
  const age = ty - by - (hadBirthday ? 0 : 1);
  return age >= 0 && age < 18;
}

function isBiologicalSex(value: string): value is BiologicalSex {
  return BIOLOGICAL_SEXES.some((sex) => sex === value);
}

/** The first problem of the draft, in the order the fields appear. */
function validate(draft: QuickPatientDraft, isMinor: boolean): string | null {
  if (draft.fullName.trim().length < 2) return "Informe o nome completo do paciente.";
  if (draft.birthDate.length === 0) return "Informe a data de nascimento.";
  const phone = stripNonDigits(draft.phone);
  if (phone.length < 10 || phone.length > 13) {
    return "Informe um telefone válido com DDD (10 ou 11 dígitos).";
  }
  if (isMinor && draft.guardianName.trim().length < 2) {
    return "Para menores de 18 anos, informe o nome do responsável legal.";
  }
  if (isMinor && draft.guardianRelationship.trim().length < 2) {
    return "Para menores de 18 anos, informe o vínculo do responsável.";
  }
  return null;
}

export interface QuickPatientFormProps {
  readonly onCreated: (patient: { readonly id: string; readonly label: string }) => void;
  readonly onCancel: () => void;
}

/** A short cadastro (name, birth date, sex, phone) to book someone who is not registered yet. */
export function QuickPatientForm({ onCreated, onCancel }: QuickPatientFormProps) {
  const [draft, setDraft] = useState<QuickPatientDraft>(EMPTY_DRAFT);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isMinor = draft.birthDate.length > 0 && isMinorOn(draft.birthDate, getTodayBahiaIso());
  const set = (patch: Partial<QuickPatientDraft>): void =>
    setDraft((prev) => ({ ...prev, ...patch }));

  async function create(): Promise<void> {
    if (busy) return;
    const problem = validate(draft, isMinor);
    setError(problem);
    if (problem !== null) return;
    const mother = draft.motherName.trim();
    const cpf = stripNonDigits(draft.cpf);
    const payload: Record<string, unknown> = {
      fullName: draft.fullName.trim(),
      birthDate: draft.birthDate,
      biologicalSex: draft.biologicalSex,
      phone: stripNonDigits(draft.phone),
      phoneIsWhatsapp: true,
      motherName: mother.length >= 2 ? mother : null,
      motherNameUnknown: mother.length < 2,
      ...(cpf.length > 0 ? { cpf } : {}),
      ...(isMinor
        ? {
            guardianName: draft.guardianName.trim(),
            guardianRelationship: draft.guardianRelationship.trim(),
          }
        : {}),
    };
    setBusy(true);
    try {
      const response = await apiFetch("/api/v1/patients", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(payload),
      });
      const rawBody: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const parsed = parseApiError(rawBody, "Não foi possível cadastrar o paciente.");
        const detail = parsed.fieldMessages[0];
        setError(detail === undefined ? parsed.message : `${parsed.message} ${detail}`);
        return;
      }
      const created = createdPatientSchema.safeParse(rawBody);
      if (!created.success) {
        setError("Paciente cadastrado, mas a resposta veio incompleta. Busque pelo nome.");
        return;
      }
      const social = created.data.data.socialName?.trim() ?? "";
      onCreated({
        id: created.data.data.id,
        label: social.length > 0 ? social : created.data.data.fullName,
      });
    } catch {
      setError("Não foi possível falar com o servidor. Verifique a conexão e tente de novo.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <fieldset className="flex flex-col gap-3 rounded-lg border border-neutral-200 p-3">
      <legend className="px-1 text-sm font-semibold text-neutral-900">Cadastro rápido</legend>
      {error === null ? null : <InlineAlert tone="error">{error}</InlineAlert>}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Field label="Nome completo">
            {(control) => (
              <input
                {...control}
                data-autofocus
                autoComplete="off"
                value={draft.fullName}
                onChange={(event) => set({ fullName: event.target.value })}
              />
            )}
          </Field>
        </div>
        <Field label="CPF (opcional)">
          {(control) => (
            <input
              {...control}
              inputMode="numeric"
              autoComplete="off"
              value={draft.cpf}
              onChange={(event) => set({ cpf: event.target.value })}
            />
          )}
        </Field>
        <Field label="Telefone (WhatsApp)" hint="Com DDD">
          {(control) => (
            <input
              {...control}
              type="tel"
              autoComplete="off"
              value={draft.phone}
              onChange={(event) => set({ phone: event.target.value })}
            />
          )}
        </Field>
        <Field label="Data de nascimento">
          {(control) => (
            <DateField
              {...control}
              value={draft.birthDate}
              onValueChange={(nextValue) => set({ birthDate: nextValue })}
            />
          )}
        </Field>
        <Field label="Sexo">
          {(control) => (
            <select
              {...control}
              value={draft.biologicalSex}
              onChange={(event) => {
                if (isBiologicalSex(event.target.value)) {
                  set({ biologicalSex: event.target.value });
                }
              }}
            >
              {BIOLOGICAL_SEXES.map((sex) => (
                <option key={sex} value={sex}>
                  {BIOLOGICAL_SEX_LABELS[sex]}
                </option>
              ))}
            </select>
          )}
        </Field>
        <div className="sm:col-span-2">
          <Field label="Nome da mãe (opcional)" hint="Pode ficar em branco se não souber agora.">
            {(control) => (
              <input
                {...control}
                autoComplete="off"
                value={draft.motherName}
                onChange={(event) => set({ motherName: event.target.value })}
              />
            )}
          </Field>
        </div>
        {isMinor ? (
          <>
            <Field label="Responsável legal">
              {(control) => (
                <input
                  {...control}
                  autoComplete="off"
                  value={draft.guardianName}
                  onChange={(event) => set({ guardianName: event.target.value })}
                />
              )}
            </Field>
            <Field label="Vínculo" hint="Mãe, pai, tutor…">
              {(control) => (
                <input
                  {...control}
                  autoComplete="off"
                  value={draft.guardianRelationship}
                  onChange={(event) => set({ guardianRelationship: event.target.value })}
                />
              )}
            </Field>
          </>
        ) : null}
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button size="sm" onClick={onCancel} disabled={busy}>
          Voltar para a busca
        </Button>
        <Button
          size="sm"
          variant="primary"
          loading={busy}
          onClick={() => {
            void create();
          }}
        >
          Cadastrar e selecionar
        </Button>
      </div>
    </fieldset>
  );
}
