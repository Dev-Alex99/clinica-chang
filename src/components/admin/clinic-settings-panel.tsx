"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Form } from "@/components/ui/form";
import type { FormErrors } from "@/components/ui/form";
import { InlineAlert } from "@/components/ui/inline-alert";
import { LoadingState } from "@/components/ui/loading-state";
import { Panel } from "@/components/ui/panel";
import { adminRequest } from "./admin-request";
import { ClinicPrivacyFlagsPanel } from "./clinic-privacy-flags-panel";
import { CLINIC_SETTINGS_SCOPE_NOTICE_PT } from "./clinic-settings-notices";

const LOAD_ERROR = "Não foi possível carregar os dados da clínica.";

const clinicSettingsSchema = z.object({
  clinicId: z.string(),
  slug: z.string(),
  displayName: z.string(),
  legalName: z.string(),
  cnpj: z.string().nullable(),
  cnes: z.string().nullable(),
  addressStreet: z.string().nullable(),
  addressNumber: z.string().nullable(),
  addressComplement: z.string().nullable(),
  addressNeighborhood: z.string().nullable(),
  addressCep: z.string().nullable(),
  addressUf: z.string().nullable(),
  city: z.string().nullable(),
  phone: z.string().nullable(),
  email: z.string().nullable(),
  dpoName: z.string().nullable(),
  dpoEmail: z.string().nullable(),
  dpoPhone: z.string().nullable(),
  verificationPrefix: z.string(),
  receptionPreTriageEnabled: z.boolean(),
  tvShowFullNamesEnabled: z.boolean(),
  voiceDictationEnabled: z.boolean(),
  updatedAt: z.string(),
});

const clinicSettingsResponseSchema = z.object({ settings: clinicSettingsSchema });

type ClinicSettingsDto = z.infer<typeof clinicSettingsSchema>;
type FormField = Exclude<
  keyof ClinicSettingsDto,
  | "clinicId"
  | "slug"
  | "updatedAt"
  | "receptionPreTriageEnabled"
  | "tvShowFullNamesEnabled"
  | "voiceDictationEnabled"
>;
type FormValues = Record<FormField, string>;

const EMPTY_FORM: FormValues = {
  displayName: "",
  legalName: "",
  cnpj: "",
  cnes: "",
  addressStreet: "",
  addressNumber: "",
  addressComplement: "",
  addressNeighborhood: "",
  addressCep: "",
  addressUf: "",
  city: "",
  phone: "",
  email: "",
  dpoName: "",
  dpoEmail: "",
  dpoPhone: "",
  verificationPrefix: "",
};

interface FieldSpec {
  readonly name: FormField;
  readonly label: string;
  readonly required?: boolean;
  readonly maxLength: number;
  readonly autoComplete: string;
  readonly type?: "text" | "email" | "tel";
  readonly inputMode?: "numeric";
  readonly placeholder?: string;
  readonly wide?: boolean;
  readonly hint?: string;
}

/** Order and wording of the form, in pt-BR. `section-clinic` keeps autofill from mixing in the admin's own data. */
const FIELDS: readonly FieldSpec[] = [
  {
    name: "displayName",
    label: "Nome da clínica",
    required: true,
    maxLength: 160,
    autoComplete: "section-clinic organization",
    placeholder: "Ex.: Clínica São Lucas",
  },
  {
    name: "legalName",
    label: "Razão social",
    required: true,
    maxLength: 200,
    autoComplete: "off",
    placeholder: "Ex.: Clínica São Lucas Serviços Médicos Ltda",
  },
  {
    name: "cnpj",
    label: "CNPJ",
    maxLength: 32,
    autoComplete: "off",
    placeholder: "00.000.000/0001-00",
  },
  {
    name: "cnes",
    label: "CNES",
    maxLength: 32,
    autoComplete: "off",
    inputMode: "numeric",
    placeholder: "1234567",
  },
  {
    name: "addressStreet",
    label: "Logradouro",
    required: true,
    maxLength: 500,
    autoComplete: "section-clinic address-line1",
    placeholder: "Ex.: Rua Roque Reinaldo",
    wide: true,
  },
  {
    name: "addressNumber",
    label: "Número",
    maxLength: 20,
    autoComplete: "off",
    placeholder: "Ex.: 11",
  },
  {
    name: "addressComplement",
    label: "Complemento",
    maxLength: 120,
    autoComplete: "section-clinic address-line2",
    placeholder: "Ex.: Sala 2",
  },
  {
    name: "addressNeighborhood",
    label: "Bairro",
    maxLength: 120,
    autoComplete: "section-clinic address-level3",
    placeholder: "Ex.: Ruy Falcão",
  },
  {
    name: "addressCep",
    label: "CEP",
    maxLength: 9,
    autoComplete: "section-clinic postal-code",
    inputMode: "numeric",
    placeholder: "45890-000",
  },
  {
    name: "city",
    label: "Cidade",
    required: true,
    maxLength: 120,
    autoComplete: "section-clinic address-level2",
    placeholder: "Ex.: Pau Brasil",
  },
  {
    name: "addressUf",
    label: "UF",
    maxLength: 2,
    autoComplete: "section-clinic address-level1",
    placeholder: "BA",
  },
  {
    name: "phone",
    label: "Telefone",
    type: "tel",
    maxLength: 40,
    autoComplete: "section-clinic work tel",
    placeholder: "(73) 3284-1234",
  },
  {
    name: "email",
    label: "E-mail",
    type: "email",
    maxLength: 160,
    autoComplete: "section-clinic work email",
    placeholder: "contato@clinica.com.br",
  },
  {
    name: "verificationPrefix",
    label: "Prefixo de verificação",
    required: true,
    maxLength: 4,
    autoComplete: "off",
    placeholder: "CC",
    hint: "De 2 a 4 letras, impresso no código de verificação dos documentos (ex.: CC-XXXX-XXXX-XXXX).",
  },
];

/** The encarregado (DPO) named in the clinic's public privacy notice (LGPD art. 41). */
const DPO_FIELDS: readonly FieldSpec[] = [
  {
    name: "dpoName",
    label: "Nome do encarregado",
    maxLength: 160,
    autoComplete: "off",
    placeholder: "Ex.: Maria Souza",
    wide: true,
  },
  {
    name: "dpoEmail",
    label: "E-mail do encarregado",
    type: "email",
    maxLength: 160,
    autoComplete: "off",
    placeholder: "privacidade@clinica.com.br",
  },
  {
    name: "dpoPhone",
    label: "Telefone do encarregado",
    type: "tel",
    maxLength: 40,
    autoComplete: "off",
    placeholder: "(73) 99999-1234",
  },
];

const ALL_FIELDS: readonly FieldSpec[] = [...FIELDS, ...DPO_FIELDS];

function toFormValues(settings: ClinicSettingsDto): FormValues {
  const values = { ...EMPTY_FORM };
  for (const field of ALL_FIELDS) {
    values[field.name] = settings[field.name] ?? "";
  }
  return values;
}

/** Body of the PATCH: optional fields sent empty become `null` on the server. */
function toRequestBody(values: FormValues): Record<FormField, string> {
  const body = { ...values };
  for (const field of ALL_FIELDS) {
    body[field.name] = values[field.name].trim();
  }
  return body;
}

function formatDateTimeBahia(isoString: string): string {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Bahia",
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(isoString));
}

/**
 * Administração › Clínica: the active clinic's legal and contact data, printed on its
 * documents, and how its reception works (who records the triage).
 */
export function ClinicSettingsPanel() {
  const idPrefix = useId();
  const [settings, setSettings] = useState<ClinicSettingsDto | null>(null);
  const [values, setValues] = useState<FormValues>(EMPTY_FORM);
  const [receptionPreTriageEnabled, setReceptionPreTriageEnabled] = useState(true);
  const [tvShowFullNamesEnabled, setTvShowFullNamesEnabled] = useState(false);
  const [voiceDictationEnabled, setVoiceDictationEnabled] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FormErrors>({});

  const applySettings = useCallback((next: ClinicSettingsDto) => {
    setSettings(next);
    setValues(toFormValues(next));
    setReceptionPreTriageEnabled(next.receptionPreTriageEnabled);
    setTvShowFullNamesEnabled(next.tvShowFullNamesEnabled);
    setVoiceDictationEnabled(next.voiceDictationEnabled);
  }, []);

  useEffect(() => {
    let active = true;
    void adminRequest("/api/v1/admin/settings", clinicSettingsResponseSchema, LOAD_ERROR).then(
      (result) => {
        if (!active) return;
        if (result.ok) applySettings(result.data.settings);
        else setLoadError(result.message);
        setIsLoading(false);
      },
    );
    return () => {
      active = false;
    };
  }, [applySettings]);

  async function handleSubmit(): Promise<void> {
    if (isSaving) {
      return;
    }
    setIsSaving(true);
    setFeedback(null);
    setSaveError(null);
    setFieldErrors({});
    const result = await adminRequest(
      "/api/v1/admin/settings",
      clinicSettingsResponseSchema,
      "Não foi possível salvar os dados da clínica.",
      {
        method: "PATCH",
        body: {
          ...toRequestBody(values),
          receptionPreTriageEnabled,
          tvShowFullNamesEnabled,
          voiceDictationEnabled,
        },
      },
    );
    setIsSaving(false);
    if (!result.ok) {
      setSaveError(result.message);
      setFieldErrors(result.fieldErrors);
      return;
    }
    applySettings(result.data.settings);
    setFeedback("Dados atualizados — os novos PDFs já usarão estas informações.");
  }

  function renderFields(fields: readonly FieldSpec[]) {
    return (
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {fields.map((field) => (
          <div key={field.name} className={field.wide === true ? "sm:col-span-2" : undefined}>
            <Field
              label={field.label}
              name={field.name}
              required={field.required === true}
              hint={field.hint}
            >
              {(control) => (
                <input
                  {...control}
                  type={field.type ?? "text"}
                  maxLength={field.maxLength}
                  autoComplete={field.autoComplete}
                  inputMode={field.inputMode}
                  placeholder={field.placeholder}
                  value={values[field.name]}
                  onChange={(event) => {
                    const next = event.target.value;
                    setValues((previous) => ({ ...previous, [field.name]: next }));
                  }}
                />
              )}
            </Field>
          </div>
        ))}
      </div>
    );
  }

  if (isLoading) {
    return (
      <Panel title="Dados impressos nos documentos">
        <LoadingState label="Carregando os dados da clínica" rows={6} />
      </Panel>
    );
  }

  if (loadError !== null) {
    return <InlineAlert tone="error">{loadError}</InlineAlert>;
  }

  return (
    <Form
      aria-label="Dados da clínica"
      errors={fieldErrors}
      error={saveError}
      onSubmit={handleSubmit}
      className="flex flex-col gap-6"
    >
      <Panel title="Dados impressos nos documentos">
        <div className="flex flex-col gap-4">
          <p className="text-sm text-neutral-600">
            {CLINIC_SETTINGS_SCOPE_NOTICE_PT} Nome, razão social, logradouro, cidade e prefixo são
            obrigatórios.
          </p>
          {renderFields(FIELDS)}
        </div>
      </Panel>

      <Panel title="Encarregado de dados (LGPD)">
        <div className="flex flex-col gap-4">
          <p className="text-sm text-neutral-600">
            Publicado no Aviso de Privacidade da clínica, para os pacientes exercerem seus direitos.
            Sem encarregado, o aviso informa o telefone e o e-mail da clínica.
            {settings === null ? null : (
              <>
                {" "}
                <a
                  href={`/privacidade/${settings.slug}`}
                  target="_blank"
                  rel="noopener"
                  className="font-medium text-primary-700 underline underline-offset-2"
                >
                  Ver o Aviso de Privacidade
                </a>
              </>
            )}
          </p>
          {renderFields(DPO_FIELDS)}
        </div>
      </Panel>

      <Panel title="Atendimento">
        <label className="flex items-start gap-3 text-sm font-medium text-neutral-900">
          <input
            type="checkbox"
            checked={receptionPreTriageEnabled}
            onChange={(event) => setReceptionPreTriageEnabled(event.target.checked)}
            aria-describedby={`${idPrefix}-pre-triage-hint`}
            className="mt-0.5 h-4 w-4 shrink-0 accent-primary-600"
          />
          A recepção registra a triagem (motivo e sinais vitais)
        </label>
        <p id={`${idPrefix}-pre-triage-hint`} className="mt-1 pl-7 text-sm text-neutral-600">
          O médico sempre pode registrar a triagem. Não se aplica a atendimentos de Psicologia.
        </p>
      </Panel>

      <ClinicPrivacyFlagsPanel
        tvShowFullNamesEnabled={tvShowFullNamesEnabled}
        onTvShowFullNamesChange={setTvShowFullNamesEnabled}
        voiceDictationEnabled={voiceDictationEnabled}
        onVoiceDictationChange={setVoiceDictationEnabled}
      />

      <div className="flex flex-col gap-3">
        {feedback === null ? null : <InlineAlert tone="success">{feedback}</InlineAlert>}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-neutral-600">
            {settings === null
              ? null
              : `Última atualização: ${formatDateTimeBahia(settings.updatedAt)}`}
          </p>
          <Button type="submit" variant="primary" loading={isSaving}>
            Salvar dados da clínica
          </Button>
        </div>
      </div>
    </Form>
  );
}
