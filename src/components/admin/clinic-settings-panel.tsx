"use client";

import { useCallback, useEffect, useId, useState } from "react";
import type { FormEvent } from "react";
import { z } from "zod";
import { extractApiErrorMessage } from "@/components/admin/admin-api-errors";
import { apiFetch } from "@/lib/client/api-fetch";
import { ClinicSettingsScopeNotice, ClinicSettingsSummary } from "./clinic-settings-notices";

const clinicSettingsSchema = z.object({
  clinicId: z.string(),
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
  verificationPrefix: z.string(),
  receptionPreTriageEnabled: z.boolean(),
  updatedAt: z.string(),
});

const clinicSettingsResponseSchema = z.object({ settings: clinicSettingsSchema });

type ClinicSettingsDto = z.infer<typeof clinicSettingsSchema>;
type FormField = Exclude<
  keyof ClinicSettingsDto,
  "clinicId" | "updatedAt" | "receptionPreTriageEnabled"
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

const INPUT_CLASS =
  "mt-1 block w-full rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5 text-xs text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent/60";

function toFormValues(settings: ClinicSettingsDto): FormValues {
  const values = { ...EMPTY_FORM };
  for (const field of FIELDS) {
    values[field.name] = settings[field.name] ?? "";
  }
  return values;
}

/** Body of the PATCH: optional fields sent empty become `null` on the server. */
function toRequestBody(values: FormValues): Record<FormField, string> {
  const body = { ...values };
  for (const field of FIELDS) {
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

interface ClinicSettingsPanelProps {
  /** Changes when the dashboard asks every panel to reload. */
  readonly refreshKey: number;
  /** Called after a save, so the audit console can show the new event. */
  readonly onSaved: () => void;
}

/** "Dados da Clínica (PDFs)": legal and contact data of the active clinic, printed on its documents. */
export function ClinicSettingsPanel({ refreshKey, onSaved }: ClinicSettingsPanelProps) {
  const idPrefix = useId();
  const [settings, setSettings] = useState<ClinicSettingsDto | null>(null);
  const [values, setValues] = useState<FormValues>(EMPTY_FORM);
  const [receptionPreTriageEnabled, setReceptionPreTriageEnabled] = useState(true);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isExpanded, setIsExpanded] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [feedback, setFeedback] = useState<{
    readonly kind: "success" | "error";
    readonly message: string;
  } | null>(null);

  const applySettings = useCallback((next: ClinicSettingsDto) => {
    setSettings(next);
    setValues(toFormValues(next));
    setReceptionPreTriageEnabled(next.receptionPreTriageEnabled);
  }, []);

  const load = useCallback(async () => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const response = await apiFetch("/api/v1/admin/settings", {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
      });
      const json: unknown = await response.json();
      if (!response.ok) {
        throw new Error(
          extractApiErrorMessage(json, "Não foi possível carregar os dados da clínica."),
        );
      }
      applySettings(clinicSettingsResponseSchema.parse(json).settings);
    } catch (error: unknown) {
      setLoadError(
        error instanceof Error ? error.message : "Erro ao carregar os dados da clínica.",
      );
    } finally {
      setIsLoading(false);
    }
  }, [applySettings]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (isSaving) {
      return;
    }
    setIsSaving(true);
    setFeedback(null);
    try {
      const response = await apiFetch("/api/v1/admin/settings", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...toRequestBody(values), receptionPreTriageEnabled }),
      });
      const json: unknown = await response.json();
      if (!response.ok) {
        setFeedback({
          kind: "error",
          message: extractApiErrorMessage(json, "Não foi possível salvar os dados da clínica."),
        });
        return;
      }
      applySettings(clinicSettingsResponseSchema.parse(json).settings);
      setFeedback({
        kind: "success",
        message: "Dados atualizados — os novos PDFs já usarão estas informações.",
      });
      onSaved();
    } catch {
      setFeedback({ kind: "error", message: "Erro de comunicação ao salvar os dados da clínica." });
    } finally {
      setIsSaving(false);
    }
  }

  return (
    <section
      aria-labelledby={`${idPrefix}-title`}
      className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id={`${idPrefix}-title`} className="text-sm font-bold text-neutral-900">
          Dados da Clínica (PDFs)
        </h2>
        <button
          type="button"
          aria-expanded={isExpanded}
          onClick={() => setIsExpanded((previous) => !previous)}
          className="inline-flex min-h-7 items-center gap-1 rounded-lg border border-neutral-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-neutral-900 transition-colors hover:bg-neutral-50"
        >
          {isExpanded ? "Recolher" : "Expandir"}
        </button>
      </div>

      <ClinicSettingsScopeNotice />
      {!isExpanded && settings !== null && (
        <ClinicSettingsSummary
          clinicName={settings.displayName}
          city={settings.city ?? ""}
          cnpj={settings.cnpj}
        />
      )}

      {isExpanded && (
        <div className="mt-3 border-t border-neutral-100 pt-3">
          {loadError !== null && (
            <div
              role="alert"
              className="mb-3 rounded-lg border border-danger-200 bg-danger-50 px-3 py-2 text-xs font-medium text-danger-900"
            >
              {loadError}
            </div>
          )}

          <div role="status" aria-live="polite">
            {feedback !== null && (
              <div
                className={`mb-3 rounded-lg border px-3 py-2 text-xs font-medium ${
                  feedback.kind === "success"
                    ? "border-success-200 bg-success-50 text-success-900"
                    : "border-danger-200 bg-danger-50 text-danger-900"
                }`}
              >
                {feedback.message}
              </div>
            )}
          </div>

          {isLoading ? (
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div className="h-9 animate-pulse rounded-lg bg-neutral-100" />
              <div className="h-9 animate-pulse rounded-lg bg-neutral-100" />
              <div className="h-9 animate-pulse rounded-lg bg-neutral-100 sm:col-span-2" />
            </div>
          ) : (
            <form
              aria-label="Dados da clínica"
              onSubmit={(event) => {
                void handleSubmit(event);
              }}
              className="space-y-3"
            >
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {FIELDS.map((field) => {
                  const inputId = `${idPrefix}-${field.name}`;
                  return (
                    <div
                      key={field.name}
                      className={field.wide === true ? "sm:col-span-2" : undefined}
                    >
                      <label
                        htmlFor={inputId}
                        className="block text-[11px] font-semibold text-neutral-900"
                      >
                        {field.label}
                        {field.required === true && (
                          <span aria-hidden="true" className="text-danger-600">
                            {" *"}
                          </span>
                        )}
                      </label>
                      <input
                        id={inputId}
                        name={field.name}
                        type={field.type ?? "text"}
                        required={field.required === true}
                        maxLength={field.maxLength}
                        autoComplete={field.autoComplete}
                        inputMode={field.inputMode}
                        placeholder={field.placeholder}
                        aria-describedby={field.hint !== undefined ? `${inputId}-hint` : undefined}
                        value={values[field.name]}
                        onChange={(event) => {
                          const next = event.target.value;
                          setValues((previous) => ({ ...previous, [field.name]: next }));
                        }}
                        className={INPUT_CLASS}
                      />
                      {field.hint !== undefined && (
                        <p id={`${inputId}-hint`} className="mt-1 text-[11px] text-neutral-500">
                          {field.hint}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="rounded-lg border border-neutral-200 px-3 py-2">
                <label className="flex items-start gap-2 text-xs font-semibold text-neutral-900">
                  <input
                    type="checkbox"
                    checked={receptionPreTriageEnabled}
                    onChange={(event) => setReceptionPreTriageEnabled(event.target.checked)}
                    aria-describedby={`${idPrefix}-pre-triage-hint`}
                    className="mt-0.5 h-4 w-4 accent-primary-600"
                  />
                  A recepção registra a triagem (motivo e sinais vitais)
                </label>
                <p
                  id={`${idPrefix}-pre-triage-hint`}
                  className="mt-1 pl-6 text-[11px] text-neutral-500"
                >
                  O médico sempre pode registrar a triagem. Não se aplica a atendimentos de
                  Psicologia.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-neutral-100 pt-2.5">
                <p className="text-[11px] text-neutral-500">
                  {settings !== null
                    ? `Última atualização: ${formatDateTimeBahia(settings.updatedAt)}`
                    : "Estas informações aparecem no cabeçalho dos documentos PDF emitidos."}
                </p>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="inline-flex min-h-8 items-center rounded-lg bg-primary-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-1 disabled:opacity-60"
                >
                  {isSaving ? "Salvando..." : "Salvar dados da clínica"}
                </button>
              </div>
            </form>
          )}
        </div>
      )}
    </section>
  );
}
