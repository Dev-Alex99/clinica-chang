"use client";

import { Field } from "@/components/ui/field";
import { SpinnerIcon } from "@/components/ui/icons";
import { formatCepInput, formatCpfInput, formatPhoneInput } from "./input-masks";
import {
  OnboardingCheckbox,
  OnboardingSection,
  OnboardingSelectField,
  OnboardingTextField,
  type OnboardingBinding,
} from "./onboarding-controls";
import { BIOLOGICAL_SEX_OPTIONS, BRAZILIAN_UFS, RACE_COLOR_OPTIONS } from "./onboarding-model";
import { TOUCH_CONTROL_TEXT } from "./public-page-shell";
import type { CepLookup } from "./use-cep-lookup";

const UF_OPTIONS = BRAZILIAN_UFS.map((uf) => ({ value: uf, label: uf }));

/*
 * Autofill: the patient fills the form for themself, so their own name, birthday, phone, e-mail
 * and address carry the HTML tokens; data about other people (mother, guardian, emergency
 * contact) and identifiers with no token (CPF) are `off`.
 */

export function PersonalFields({ form }: { readonly form: OnboardingBinding }) {
  const { values, errors, update } = form;
  return (
    <OnboardingSection legend="Dados pessoais">
      <OnboardingTextField
        form={form}
        name="fullName"
        label="Nome completo"
        hint="Como consta no documento."
        autoComplete="name"
        enterKeyHint="next"
      />
      <OnboardingTextField
        form={form}
        name="socialName"
        label="Nome social (opcional)"
        hint="Como prefere ser chamado(a)."
        autoComplete="nickname"
      />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <OnboardingTextField
          form={form}
          name="cpf"
          label="CPF (opcional)"
          autoComplete="off"
          inputMode="numeric"
          enterKeyHint="next"
          maxLength={14}
          placeholder="000.000.000-00"
          format={formatCpfInput}
          numeric
        />
        <OnboardingTextField
          form={form}
          name="birthDate"
          label="Data de nascimento"
          type="date"
          autoComplete="bday"
          numeric
        />
      </div>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <OnboardingSelectField
          label="Sexo biológico"
          name="biologicalSex"
          autoComplete="off"
          value={values.biologicalSex}
          options={BIOLOGICAL_SEX_OPTIONS}
          placeholder="Selecione"
          error={errors.biologicalSex}
          onChange={(value) => update("biologicalSex", value)}
        />
        <OnboardingSelectField
          label="Raça/cor"
          name="raceColor"
          autoComplete="off"
          value={values.raceColor}
          options={RACE_COLOR_OPTIONS}
          onChange={(value) => update("raceColor", value)}
        />
      </div>
      <div className="flex flex-col gap-1">
        <OnboardingTextField
          form={form}
          name="motherName"
          label="Nome da mãe"
          autoComplete="off"
          disabled={values.motherNameUnknown}
          placeholder={values.motherNameUnknown ? "Não consta no documento" : undefined}
        />
        <OnboardingCheckbox
          form={form}
          name="motherNameUnknown"
          onToggle={(checked) => {
            if (checked) update("motherName", "");
          }}
        >
          Não consta
        </OnboardingCheckbox>
      </div>
    </OnboardingSection>
  );
}

export function GuardianFields({ form }: { readonly form: OnboardingBinding }) {
  return (
    <OnboardingSection legend="Responsável legal">
      <p className="text-sm text-neutral-700">Obrigatório para pacientes menores de 18 anos.</p>
      <OnboardingTextField
        form={form}
        name="guardianName"
        label="Nome do responsável legal"
        autoComplete="off"
      />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <OnboardingTextField
          form={form}
          name="guardianRelationship"
          label="Vínculo / parentesco"
          hint="Ex.: mãe, pai, tutor."
          autoComplete="off"
        />
        <OnboardingTextField
          form={form}
          name="guardianCpf"
          label="CPF do responsável (opcional)"
          autoComplete="off"
          inputMode="numeric"
          maxLength={14}
          placeholder="000.000.000-00"
          format={formatCpfInput}
          numeric
        />
      </div>
    </OnboardingSection>
  );
}

export function ContactFields({ form }: { readonly form: OnboardingBinding }) {
  return (
    <OnboardingSection legend="Contato">
      <div className="flex flex-col gap-1">
        <OnboardingTextField
          form={form}
          name="phone"
          label="Telefone (WhatsApp)"
          hint="Com DDD."
          type="tel"
          inputMode="tel"
          autoComplete="tel-national"
          maxLength={15}
          placeholder="(71) 99999-9999"
          format={formatPhoneInput}
          numeric
        />
        <OnboardingCheckbox form={form} name="phoneIsWhatsapp">
          Este número também recebe mensagens por WhatsApp
        </OnboardingCheckbox>
      </div>
      <OnboardingTextField
        form={form}
        name="email"
        label="E-mail (opcional)"
        type="email"
        autoComplete="email"
        placeholder="voce@exemplo.com.br"
      />
    </OnboardingSection>
  );
}

export function AddressFields({
  form,
  cepLookup,
}: {
  readonly form: OnboardingBinding;
  readonly cepLookup: CepLookup;
}) {
  const { values, update } = form;
  return (
    <OnboardingSection legend="Endereço (opcional)">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1">
          <OnboardingTextField
            form={form}
            name="addressCep"
            label="CEP"
            hint="O endereço é preenchido a partir do CEP."
            autoComplete="postal-code"
            inputMode="numeric"
            maxLength={9}
            placeholder="40000-000"
            format={formatCepInput}
            numeric
            adornment={
              cepLookup.state === "loading" ? (
                <span className="pointer-events-none absolute top-1/2 right-3 -translate-y-1/2 text-neutral-500">
                  <SpinnerIcon />
                </span>
              ) : undefined
            }
          />
          {cepLookup.message === null || form.errors.addressCep !== undefined ? null : (
            <p
              role="status"
              className={`text-sm ${cepLookup.state === "found" ? "text-success-text" : "text-neutral-600"}`}
            >
              {cepLookup.message}
            </p>
          )}
        </div>
        <OnboardingTextField
          form={form}
          name="addressNumber"
          label="Número"
          hint="Ou S/N."
          autoComplete="off"
        />
      </div>
      <OnboardingTextField
        form={form}
        name="addressStreet"
        label="Rua"
        autoComplete="address-line1"
      />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <OnboardingTextField
          form={form}
          name="addressNeighborhood"
          label="Bairro"
          autoComplete="address-level3"
        />
        <OnboardingTextField
          form={form}
          name="addressComplement"
          label="Complemento"
          hint="Apto, bloco, referência."
          autoComplete="address-line2"
        />
      </div>
      <div className="grid grid-cols-[1fr_6rem] gap-4">
        <OnboardingTextField
          form={form}
          name="addressCity"
          label="Cidade"
          autoComplete="address-level2"
        />
        <OnboardingSelectField
          label="UF"
          name="addressUf"
          autoComplete="address-level1"
          value={values.addressUf}
          options={UF_OPTIONS}
          onChange={(value) => update("addressUf", value)}
        />
      </div>
    </OnboardingSection>
  );
}

export function AdditionalFields({ form }: { readonly form: OnboardingBinding }) {
  return (
    <OnboardingSection legend="Informações adicionais (opcional)">
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <OnboardingTextField
          form={form}
          name="emergencyContactName"
          label="Contato de emergência"
          hint="Um familiar ou amigo."
          autoComplete="off"
        />
        <OnboardingTextField
          form={form}
          name="emergencyContactPhone"
          label="Telefone de emergência"
          type="tel"
          inputMode="tel"
          autoComplete="off"
          maxLength={15}
          placeholder="(71) 99999-9999"
          format={formatPhoneInput}
          numeric
        />
      </div>
      <Field
        label="Alergias conhecidas"
        hint="Medicamentos, alimentos ou substâncias (ex.: dipirona, penicilina, látex)."
      >
        {(control) => (
          <textarea
            {...control}
            className={`${control.className} ${TOUCH_CONTROL_TEXT}`}
            name="reportedAllergies"
            rows={3}
            maxLength={500}
            autoComplete="off"
            value={form.values.reportedAllergies}
            onChange={(event) => form.update("reportedAllergies", event.target.value)}
          />
        )}
      </Field>
    </OnboardingSection>
  );
}
