"use client";

import type { ReactNode } from "react";
import { BIOLOGICAL_SEXES, RACE_COLORS } from "@/db/schema/enums";
import type { BiologicalSex, RaceColor } from "@/db/schema/enums";
import { formatCpfInput, formatCepInput, formatPhoneInput } from "@/components/public/input-masks";
import { DateField } from "@/components/ui/date-field";
import { Field } from "@/components/ui/field";
import { InlineAlert } from "@/components/ui/inline-alert";
import {
  BRAZILIAN_UFS,
  MIN_BIRTH_DATE,
  PATIENT_NAME_MAX_LENGTH,
} from "@/lib/patients/patient-schemas";
import { formatCnsInput, formAgeYears, isMinorForm } from "./patient-form-model";
import type { PatientFormErrors, PatientFormState } from "./patient-form-model";
import { LegalAgeBadges } from "./patient-badges";
import { BIOLOGICAL_SEX_LABELS, getTodayBahiaIso, RACE_COLOR_LABELS } from "./types";

export interface PatientFormSectionProps {
  readonly state: PatientFormState;
  readonly errors: PatientFormErrors;
  readonly update: (patch: Partial<PatientFormState>) => void;
}

const GUARDIAN_RELATIONSHIP_SUGGESTIONS = [
  "Mãe",
  "Pai",
  "Avó / Avô",
  "Tutor(a) legal",
  "Outro responsável",
] as const;

const CHECKBOX_CLASS = "h-4 w-4 rounded-md border-neutral-300 accent-primary-600";

function isBiologicalSex(value: string): value is BiologicalSex {
  return (BIOLOGICAL_SEXES as readonly string[]).includes(value);
}

function isRaceColor(value: string): value is RaceColor {
  return (RACE_COLORS as readonly string[]).includes(value);
}

/** One of the three blocks of SCR-04, with its own heading in the dialog's outline. */
function FormSection({
  title,
  children,
}: {
  readonly title: string;
  readonly children: ReactNode;
}) {
  return (
    <fieldset className="flex flex-col gap-4">
      <legend className="mb-3 text-base font-semibold text-neutral-900">{title}</legend>
      {children}
    </fieldset>
  );
}

/** Two columns from 640 px of dialog, one below. */
function FieldGrid({ children }: { readonly children: ReactNode }) {
  return <div className="grid gap-4 sm:grid-cols-2">{children}</div>;
}

export interface EssentialDataSectionProps extends PatientFormSectionProps {
  /** Left the CPF or CNS field: look for another patient with it. */
  readonly onDocumentBlur: (document: "cpf" | "cns") => void;
  /** The duplicate warnings, shown under the documents they are about. */
  readonly duplicateAlerts: ReactNode;
}

/** 1. Dados essenciais: what a walk-in needs in thirty seconds. */
export function EssentialDataSection({
  state,
  errors,
  update,
  onDocumentBlur,
  duplicateAlerts,
}: EssentialDataSectionProps) {
  // The server refuses a birth date out of these bounds, so the field says so before saving.
  const today = getTodayBahiaIso();
  // No age badges for a date the field is refusing ("176 anos · Prioridade 80+" for 1850).
  const birthDateAccepted =
    errors.birthDate === undefined && state.birthDate >= MIN_BIRTH_DATE && state.birthDate <= today;
  const age = birthDateAccepted ? formAgeYears(state) : null;
  return (
    <FormSection title="Dados essenciais">
      <Field label="Nome completo" name="fullName" required error={errors.fullName}>
        {(control) => (
          <input
            {...control}
            data-autofocus
            type="text"
            autoComplete="off"
            maxLength={PATIENT_NAME_MAX_LENGTH}
            value={state.fullName}
            onChange={(event) => update({ fullName: event.target.value })}
          />
        )}
      </Field>
      <Field
        label="Nome social"
        name="socialName"
        hint="Opcional: como o(a) paciente prefere ser chamado(a)."
      >
        {(control) => (
          <input
            {...control}
            type="text"
            autoComplete="off"
            maxLength={PATIENT_NAME_MAX_LENGTH}
            value={state.socialName}
            onChange={(event) => update({ socialName: event.target.value })}
          />
        )}
      </Field>
      <FieldGrid>
        <Field label="CPF" name="cpf" error={errors.cpf}>
          {(control) => (
            <input
              {...control}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              placeholder="000.000.000-00"
              value={state.cpf}
              onChange={(event) => update({ cpf: formatCpfInput(event.target.value) })}
              onBlur={() => onDocumentBlur("cpf")}
            />
          )}
        </Field>
        <Field
          label="CNS"
          name="cns"
          hint="Cartão Nacional de Saúde, 15 dígitos."
          error={errors.cns}
        >
          {(control) => (
            <input
              {...control}
              type="text"
              inputMode="numeric"
              autoComplete="off"
              value={state.cns}
              onChange={(event) => update({ cns: formatCnsInput(event.target.value) })}
              onBlur={() => onDocumentBlur("cns")}
            />
          )}
        </Field>
      </FieldGrid>
      {duplicateAlerts}
      <FieldGrid>
        <div className="flex flex-col gap-2">
          <Field label="Data de nascimento" name="birthDate" required error={errors.birthDate}>
            {(control) => (
              <DateField
                {...control}
                autoComplete="bday"
                min={MIN_BIRTH_DATE}
                max={today}
                value={state.birthDate}
                onValueChange={(nextValue) => update({ birthDate: nextValue })}
              />
            )}
          </Field>
          {age === null ? null : (
            <div className="flex flex-wrap items-center gap-1.5">
              <LegalAgeBadges age={age} />
            </div>
          )}
        </div>
        <div className="flex flex-col gap-2">
          <Field label="Telefone / WhatsApp" name="phone" required error={errors.phone}>
            {(control) => (
              <input
                {...control}
                type="tel"
                inputMode="numeric"
                autoComplete="off"
                placeholder="(71) 99999-0000"
                value={state.phone}
                onChange={(event) => update({ phone: formatPhoneInput(event.target.value) })}
              />
            )}
          </Field>
          <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
            <input
              type="checkbox"
              checked={state.phoneIsWhatsapp}
              onChange={(event) => update({ phoneIsWhatsapp: event.target.checked })}
              className={CHECKBOX_CLASS}
            />
            Este número tem WhatsApp
          </label>
        </div>
      </FieldGrid>
    </FormSection>
  );
}

export interface EsusAddressSectionProps extends PatientFormSectionProps {
  readonly onCepChange: (value: string) => void;
  readonly onCepBlur: () => void;
  readonly isLookingUpCep: boolean;
  /** The ViaCEP result, as one line under the CEP. */
  readonly cepStatus: { readonly tone: "success" | "error"; readonly text: string } | null;
}

/** 2. Dados e-SUS e endereço: the e-SUS APS fields and the address (CEP fills the rest). */
export function EsusAddressSection({
  state,
  errors,
  update,
  onCepChange,
  onCepBlur,
  isLookingUpCep,
  cepStatus,
}: EsusAddressSectionProps) {
  return (
    <FormSection title="Dados e-SUS e endereço">
      <FieldGrid>
        <Field label="Sexo biológico" name="biologicalSex" required>
          {(control) => (
            <select
              {...control}
              value={state.biologicalSex}
              onChange={(event) => {
                const next = event.target.value;
                if (isBiologicalSex(next)) update({ biologicalSex: next });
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
        <Field label="Raça / cor" name="raceColor">
          {(control) => (
            <select
              {...control}
              value={state.raceColor}
              onChange={(event) => {
                const next = event.target.value;
                if (isRaceColor(next)) update({ raceColor: next });
              }}
            >
              {RACE_COLORS.map((race) => (
                <option key={race} value={race}>
                  {RACE_COLOR_LABELS[race]}
                </option>
              ))}
            </select>
          )}
        </Field>
      </FieldGrid>
      <div className="flex flex-col gap-2">
        <Field
          label="Nome da mãe"
          name="motherName"
          required={!state.motherNameUnknown}
          error={state.motherNameUnknown ? undefined : errors.motherName}
        >
          {(control) => (
            <input
              {...control}
              type="text"
              autoComplete="off"
              disabled={state.motherNameUnknown}
              maxLength={PATIENT_NAME_MAX_LENGTH}
              value={state.motherName}
              onChange={(event) => update({ motherName: event.target.value })}
            />
          )}
        </Field>
        <label className="inline-flex items-center gap-2 text-sm text-neutral-700">
          <input
            type="checkbox"
            checked={state.motherNameUnknown}
            onChange={(event) =>
              update({
                motherNameUnknown: event.target.checked,
                motherName: event.target.checked ? "" : state.motherName,
              })
            }
            className={CHECKBOX_CLASS}
          />
          Nome da mãe desconhecido
        </label>
      </div>
      <Field label="E-mail" name="email" error={errors.email}>
        {(control) => (
          <input
            {...control}
            type="email"
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            value={state.email}
            onChange={(event) => update({ email: event.target.value })}
          />
        )}
      </Field>
      <FieldGrid>
        <div className="flex flex-col gap-1">
          <Field label="CEP" name="addressCep" hint="Preenche logradouro, bairro e município.">
            {(control) => (
              <input
                {...control}
                type="text"
                inputMode="numeric"
                autoComplete="off"
                placeholder="40000-000"
                value={state.addressCep}
                onChange={(event) => onCepChange(formatCepInput(event.target.value))}
                onBlur={onCepBlur}
              />
            )}
          </Field>
          <p role="status" className="text-xs text-neutral-600">
            {isLookingUpCep ? "Buscando o CEP…" : (cepStatus?.text ?? "")}
          </p>
        </div>
        <Field label="Logradouro" name="addressStreet">
          {(control) => (
            <input
              {...control}
              type="text"
              autoComplete="off"
              value={state.addressStreet}
              onChange={(event) => update({ addressStreet: event.target.value })}
            />
          )}
        </Field>
        <Field label="Número" name="addressNumber" hint="Ou S/N.">
          {(control) => (
            <input
              {...control}
              type="text"
              autoComplete="off"
              value={state.addressNumber}
              onChange={(event) => update({ addressNumber: event.target.value })}
            />
          )}
        </Field>
        <Field label="Bairro" name="addressNeighborhood">
          {(control) => (
            <input
              {...control}
              type="text"
              autoComplete="off"
              value={state.addressNeighborhood}
              onChange={(event) => update({ addressNeighborhood: event.target.value })}
            />
          )}
        </Field>
        <Field label="Município" name="addressCity">
          {(control) => (
            <input
              {...control}
              type="text"
              autoComplete="off"
              value={state.addressCity}
              onChange={(event) => update({ addressCity: event.target.value })}
            />
          )}
        </Field>
        <Field label="UF" name="addressUf">
          {(control) => (
            <select
              {...control}
              value={state.addressUf}
              onChange={(event) => update({ addressUf: event.target.value })}
            >
              <option value="">Não informada</option>
              {BRAZILIAN_UFS.map((uf) => (
                <option key={uf} value={uf}>
                  {uf}
                </option>
              ))}
            </select>
          )}
        </Field>
      </FieldGrid>
    </FormSection>
  );
}

/** 3. Responsável e contato de emergência: the legal guardian is required under 18. */
export function GuardianSection({ state, errors, update }: PatientFormSectionProps) {
  const isMinor = isMinorForm(state);
  return (
    <FormSection title="Responsável e contato de emergência">
      {isMinor ? (
        <>
          <InlineAlert tone="info" title="Paciente menor de 18 anos">
            Informe o nome e o vínculo do responsável legal.
          </InlineAlert>
          <FieldGrid>
            <Field
              label="Nome do responsável"
              name="guardianName"
              required
              error={errors.guardianName}
            >
              {(control) => (
                <input
                  {...control}
                  type="text"
                  autoComplete="off"
                  maxLength={PATIENT_NAME_MAX_LENGTH}
                  value={state.guardianName}
                  onChange={(event) => update({ guardianName: event.target.value })}
                />
              )}
            </Field>
            <Field
              label="Vínculo"
              name="guardianRelationship"
              required
              hint="Mãe, pai, tutor(a) legal…"
              error={errors.guardianRelationship}
            >
              {(control) => (
                <input
                  {...control}
                  type="text"
                  autoComplete="off"
                  list="guardian-relationship-options"
                  value={state.guardianRelationship}
                  onChange={(event) => update({ guardianRelationship: event.target.value })}
                />
              )}
            </Field>
          </FieldGrid>
          <datalist id="guardian-relationship-options">
            {GUARDIAN_RELATIONSHIP_SUGGESTIONS.map((item) => (
              <option key={item} value={item} />
            ))}
          </datalist>
        </>
      ) : null}
      <FieldGrid>
        <Field label="Contato de emergência" name="emergencyContactName">
          {(control) => (
            <input
              {...control}
              type="text"
              autoComplete="off"
              maxLength={PATIENT_NAME_MAX_LENGTH}
              value={state.emergencyContactName}
              onChange={(event) => update({ emergencyContactName: event.target.value })}
            />
          )}
        </Field>
        <Field
          label="Telefone de emergência"
          name="emergencyContactPhone"
          error={errors.emergencyContactPhone}
        >
          {(control) => (
            <input
              {...control}
              type="tel"
              inputMode="numeric"
              autoComplete="off"
              placeholder="(71) 99999-0000"
              value={state.emergencyContactPhone}
              onChange={(event) =>
                update({ emergencyContactPhone: formatPhoneInput(event.target.value) })
              }
            />
          )}
        </Field>
      </FieldGrid>
    </FormSection>
  );
}
