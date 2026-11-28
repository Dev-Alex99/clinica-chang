"use client";

import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import { BIOLOGICAL_SEXES, RACE_COLORS } from "@/db/schema/enums";
import type { BiologicalSex, RaceColor } from "@/db/schema/enums";
import { calculateAgeYears, isMinorBirthDate } from "@/lib/patients/patient-schemas";
import { formatCns, formatCpf } from "@/lib/validators/br";
import {
  BIOLOGICAL_SEX_LABELS,
  formatIsoDateToBr,
  formatPhoneBr,
  getPatientDisplayName,
  parseApiError,
  patientsListResponseSchema,
  RACE_COLOR_LABELS,
} from "./types";
import type { PatientListItemDto } from "./types";

interface PatientFormState {
  fullName: string;
  socialName: string;
  cpf: string;
  cns: string;
  birthDate: string;
  biologicalSex: BiologicalSex;
  raceColor: RaceColor;
  motherName: string;
  motherNameUnknown: boolean;
  phone: string;
  phoneIsWhatsapp: boolean;
  guardianName: string;
  guardianRelationship: string;
}

const INITIAL_FORM_STATE: PatientFormState = {
  fullName: "",
  socialName: "",
  cpf: "",
  cns: "",
  birthDate: "",
  biologicalSex: "FEMALE",
  raceColor: "UNINFORMED",
  motherName: "",
  motherNameUnknown: false,
  phone: "",
  phoneIsWhatsapp: true,
  guardianName: "",
  guardianRelationship: "",
};

const GUARDIAN_RELATIONSHIP_SUGGESTIONS = [
  "Mãe",
  "Pai",
  "Avó / Avô",
  "Tutor(a) Legal",
  "Outro Responsável",
] as const;

export function PatientPanel() {
  const [searchQuery, setSearchQuery] = useState("");
  const [patients, setPatients] = useState<PatientListItemDto[]>([]);
  const [totalPatients, setTotalPatients] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [formState, setFormState] = useState<PatientFormState>(INITIAL_FORM_STATE);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitFieldErrors, setSubmitFieldErrors] = useState<readonly string[]>([]);
  const [duplicateField, setDuplicateField] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);

  const fetchPatients = useCallback(async (query: string) => {
    setIsLoading(true);
    setLoadError(null);
    try {
      const params = new URLSearchParams({ limit: "30" });
      if (query.trim().length > 0) {
        params.set("q", query.trim());
      }
      const response = await fetch(`/api/v1/patients?${params.toString()}`, {
        credentials: "same-origin",
        cache: "no-store",
      });

      let rawBody: unknown = null;
      try {
        rawBody = await response.json();
      } catch {
        rawBody = null;
      }

      if (!response.ok) {
        const parsedErr = parseApiError(rawBody, "Não foi possível carregar os pacientes.");
        setLoadError(parsedErr.message);
        return;
      }

      const parsed = patientsListResponseSchema.safeParse(rawBody);
      if (!parsed.success) {
        setLoadError("Formato inesperado ao listar pacientes.");
        return;
      }

      setPatients(parsed.data.data);
      setTotalPatients(parsed.data.pagination?.total ?? parsed.data.data.length);
    } catch {
      setLoadError("Erro de conexão ao buscar pacientes.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void fetchPatients(searchQuery);
    }, 250);
    return () => clearTimeout(timer);
  }, [searchQuery, fetchPatients]);

  const isMinor =
    formState.birthDate.length === 10 && isMinorBirthDate(formState.birthDate);
  const calculatedAge =
    formState.birthDate.length === 10 ? calculateAgeYears(formState.birthDate) : -1;

  function openNewPatientModal(): void {
    setFormState(INITIAL_FORM_STATE);
    setSubmitError(null);
    setSubmitFieldErrors([]);
    setDuplicateField(null);
    setIsModalOpen(true);
  }

  function closeNewPatientModal(): void {
    if (isSubmitting) {
      return;
    }
    setIsModalOpen(false);
  }

  async function handleCreatePatient(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setSubmitError(null);
    setSubmitFieldErrors([]);
    setDuplicateField(null);
    setIsSubmitting(true);

    try {
      const payload: Record<string, unknown> = {
        fullName: formState.fullName.trim(),
        socialName:
          formState.socialName.trim().length > 0 ? formState.socialName.trim() : null,
        cpf: formState.cpf.trim().length > 0 ? formState.cpf.trim() : null,
        cns: formState.cns.trim().length > 0 ? formState.cns.trim() : null,
        birthDate: formState.birthDate,
        biologicalSex: formState.biologicalSex,
        raceColor: formState.raceColor,
        motherNameUnknown: formState.motherNameUnknown,
        motherName: formState.motherNameUnknown
          ? null
          : formState.motherName.trim().length > 0
            ? formState.motherName.trim()
            : null,
        phone: formState.phone.trim(),
        phoneIsWhatsapp: formState.phoneIsWhatsapp,
      };

      if (isMinor) {
        payload.guardianName =
          formState.guardianName.trim().length > 0
            ? formState.guardianName.trim()
            : null;
        payload.guardianRelationship =
          formState.guardianRelationship.trim().length > 0
            ? formState.guardianRelationship.trim()
            : null;
      }

      const response = await fetch("/api/v1/patients", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(payload),
      });

      let rawBody: unknown = null;
      try {
        rawBody = await response.json();
      } catch {
        rawBody = null;
      }

      if (!response.ok) {
        const parsedErr = parseApiError(rawBody, "Não foi possível cadastrar o paciente.");
        if (response.status === 409) {
          setDuplicateField(parsedErr.field ?? "cpf");
          setSubmitError(parsedErr.message);
        } else {
          setSubmitError(parsedErr.message);
          setSubmitFieldErrors(parsedErr.fieldMessages);
        }
        return;
      }

      const createdName =
        formState.socialName.trim().length > 0
          ? formState.socialName.trim()
          : formState.fullName.trim();

      setIsModalOpen(false);
      setSuccessBanner(`Paciente "${createdName}" cadastrado(a) com sucesso.`);
      await fetchPatients(searchQuery);
    } catch {
      setSubmitError("Erro de conexão ao salvar o cadastro do paciente.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <section aria-label="Busca e cadastro de pacientes" className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1 max-w-2xl">
          <label htmlFor="patient-search-input" className="sr-only">
            Buscar paciente por CPF, CNS, nome, nome social ou telefone
          </label>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-slate-400"
          >
            <svg
              className="h-4 w-4"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
            >
              <circle cx="11" cy="11" r="8" />
              <line x1="21" y1="21" x2="16.65" y2="16.65" />
            </svg>
          </span>
          <input
            id="patient-search-input"
            type="search"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder="Buscar por CPF, CNS, nome, nome social ou telefone..."
            className="block min-h-11 w-full rounded-xl border border-[#C3E7EC] bg-white py-2.5 pl-10 pr-4 text-sm text-[#263547] placeholder:text-slate-400 shadow-xs focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
          />
        </div>

        <button
          type="button"
          onClick={openNewPatientModal}
          className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-xl bg-[#263547] px-4 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#1B2735] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] focus-visible:ring-offset-2"
        >
          <svg
            aria-hidden="true"
            className="h-4 w-4"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M12 5v14" />
            <path d="M5 12h14" />
          </svg>
          <span>Novo Paciente</span>
        </button>
      </div>

      {successBanner !== null && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-900"
        >
          <span>{successBanner}</span>
          <button
            type="button"
            onClick={() => setSuccessBanner(null)}
            className="text-xs font-semibold text-emerald-700 underline hover:text-emerald-900"
          >
            Fechar
          </button>
        </div>
      )}

      {loadError !== null && (
        <div
          role="alert"
          className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm font-medium text-red-800"
        >
          {loadError}
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-[#C3E7EC] bg-white shadow-xs">
        <div className="flex items-center justify-between border-b border-[#C3E7EC] bg-[#E6F6F8]/60 px-5 py-3">
          <h2 className="text-sm font-semibold text-[#263547]">
            Pacientes Cadastrados
          </h2>
          <span className="text-xs font-medium text-[#1E7A84]">
            {isLoading
              ? "Buscando..."
              : `${patients.length} de ${totalPatients} registro(s)`}
          </span>
        </div>

        {isLoading && patients.length === 0 ? (
          <div className="px-5 py-12 text-center text-sm text-slate-500">
            Carregando lista de pacientes...
          </div>
        ) : patients.length === 0 ? (
          <div className="px-5 py-12 text-center">
            <p className="text-sm font-medium text-slate-700">
              Nenhum paciente encontrado para o filtro informado.
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Verifique CPF, CNS ou nome, ou clique em &ldquo;Novo Paciente&rdquo; para realizar o cadastro e-SUS/CadSUS.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {patients.map((patient) => {
              const displayName = getPatientDisplayName(patient);
              const age = calculateAgeYears(patient.birthDate);
              const hasSocialName =
                patient.socialName !== null && patient.socialName.trim().length > 0;

              return (
                <article
                  key={patient.id}
                  className="flex flex-col gap-3 px-5 py-4 transition-colors hover:bg-[#E6F6F8]/35 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-base font-semibold text-[#263547]">
                        {displayName}
                      </h3>
                      {age >= 0 && (
                        <span className="inline-flex items-center rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-700">
                          {age} {age === 1 ? "ano" : "anos"}
                        </span>
                      )}
                      {age >= 80 && (
                        <span className="inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-900">
                          Prioridade 80+
                        </span>
                      )}
                      {age >= 60 && age < 80 && (
                        <span className="inline-flex items-center rounded-full border border-amber-200 bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                          Idoso 60+
                        </span>
                      )}
                      {age >= 0 && age < 18 && (
                        <span className="inline-flex items-center rounded-full border border-sky-200 bg-sky-50 px-2.5 py-0.5 text-xs font-semibold text-sky-800">
                          Menor de 18 anos
                        </span>
                      )}
                    </div>

                    {hasSocialName && (
                      <p className="text-xs text-slate-500">
                        Nome civil: {patient.fullName}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                      <span>
                        <strong className="font-semibold text-slate-700">Nasc.:</strong>{" "}
                        {formatIsoDateToBr(patient.birthDate)}
                      </span>
                      <span>
                        <strong className="font-semibold text-slate-700">Sexo:</strong>{" "}
                        {BIOLOGICAL_SEX_LABELS[patient.biologicalSex]}
                      </span>
                      {patient.cpf !== null && (
                        <span>
                          <strong className="font-semibold text-slate-700">CPF:</strong>{" "}
                          {formatCpf(patient.cpf)}
                        </span>
                      )}
                      {patient.cns !== null && (
                        <span>
                          <strong className="font-semibold text-slate-700">CNS:</strong>{" "}
                          {formatCns(patient.cns)}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600 sm:text-right">
                    <div>
                      <p className="font-semibold text-slate-800">
                        {formatPhoneBr(patient.phone)}
                        {patient.phoneIsWhatsapp && (
                          <span className="ml-1.5 inline-flex items-center rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-emerald-700">
                            WhatsApp
                          </span>
                        )}
                      </p>
                      {patient.addressCity !== null && (
                        <p className="mt-0.5 text-slate-500">
                          {patient.addressCity}
                          {patient.addressUf !== null ? ` — ${patient.addressUf}` : ""}
                        </p>
                      )}
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {isModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-patient-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
        >
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[#C3E7EC] bg-white shadow-xl">
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-[#C3E7EC] bg-[#E6F6F8]/60 px-6 py-4">
              <div>
                <h2
                  id="new-patient-modal-title"
                  className="text-lg font-bold text-[#263547]"
                >
                  Novo Paciente (e-SUS / CadSUS)
                </h2>
                <p className="text-xs text-slate-600">
                  Preencha os dados essenciais de identificação do paciente.
                </p>
              </div>
              <button
                type="button"
                onClick={closeNewPatientModal}
                disabled={isSubmitting}
                aria-label="Fechar formulário"
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-[#263547]/70 hover:bg-[#E6F6F8] hover:text-[#263547]"
              >
                ✕
              </button>
            </div>

            <form
              onSubmit={(event) => {
                void handleCreatePatient(event);
              }}
              className="space-y-5 p-6"
              noValidate
            >
              {submitError !== null && (
                <div
                  role="alert"
                  className={`rounded-xl border px-4 py-3 text-sm ${
                    duplicateField !== null
                      ? "border-amber-300 bg-amber-50 text-amber-950"
                      : "border-red-200 bg-red-50 text-red-800"
                  }`}
                >
                  <p className="font-semibold">
                    {duplicateField !== null
                      ? "Cadastro duplicado detectado"
                      : submitError}
                  </p>
                  {duplicateField !== null && (
                    <p className="mt-1 text-sm">{submitError}</p>
                  )}
                  {submitFieldErrors.length > 0 && (
                    <ul className="mt-2 list-disc space-y-1 pl-5 text-xs">
                      {submitFieldErrors.map((msg, index) => (
                        <li key={`${index}-${msg}`}>{msg}</li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label
                    htmlFor="patient-full-name"
                    className="mb-1 block text-sm font-semibold text-slate-800"
                  >
                    Nome Completo *
                  </label>
                  <input
                    id="patient-full-name"
                    type="text"
                    required
                    value={formState.fullName}
                    onChange={(event) =>
                      setFormState((prev) => ({
                        ...prev,
                        fullName: event.target.value,
                      }))
                    }
                    placeholder="Ex.: Maria das Graças Oliveira"
                    className="block min-h-11 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label
                    htmlFor="patient-social-name"
                    className="mb-1 block text-sm font-semibold text-slate-800"
                  >
                    Nome Social{" "}
                    <span className="font-normal text-slate-500">(opcional)</span>
                  </label>
                  <input
                    id="patient-social-name"
                    type="text"
                    value={formState.socialName}
                    onChange={(event) =>
                      setFormState((prev) => ({
                        ...prev,
                        socialName: event.target.value,
                      }))
                    }
                    placeholder="Como o(a) paciente prefere ser chamado(a)"
                    className="block min-h-11 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                  />
                </div>

                <div>
                  <label
                    htmlFor="patient-cpf"
                    className="mb-1 block text-sm font-semibold text-slate-800"
                  >
                    CPF
                  </label>
                  <input
                    id="patient-cpf"
                    type="text"
                    inputMode="numeric"
                    value={formState.cpf}
                    onChange={(event) =>
                      setFormState((prev) => ({ ...prev, cpf: event.target.value }))
                    }
                    placeholder="000.000.000-00"
                    className={`block min-h-11 w-full rounded-lg border px-3.5 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 ${
                      duplicateField === "cpf"
                        ? "border-amber-500 bg-amber-50/40 focus:border-amber-600 focus:ring-amber-500/20"
                        : "border-slate-300 focus:border-[#1E7A84] focus:ring-[#1E7A84]/20"
                    }`}
                  />
                </div>

                <div>
                  <label
                    htmlFor="patient-cns"
                    className="mb-1 block text-sm font-semibold text-slate-800"
                  >
                    CNS (Cartão Nacional de Saúde)
                  </label>
                  <input
                    id="patient-cns"
                    type="text"
                    inputMode="numeric"
                    value={formState.cns}
                    onChange={(event) =>
                      setFormState((prev) => ({ ...prev, cns: event.target.value }))
                    }
                    placeholder="15 dígitos"
                    className={`block min-h-11 w-full rounded-lg border px-3.5 py-2 text-sm text-slate-900 focus:outline-none focus:ring-2 ${
                      duplicateField === "cns"
                        ? "border-amber-500 bg-amber-50/40 focus:border-amber-600 focus:ring-amber-500/20"
                        : "border-slate-300 focus:border-[#1E7A84] focus:ring-[#1E7A84]/20"
                    }`}
                  />
                </div>

                <div>
                  <label
                    htmlFor="patient-birth-date"
                    className="mb-1 block text-sm font-semibold text-slate-800"
                  >
                    Data de Nascimento *
                  </label>
                  <input
                    id="patient-birth-date"
                    type="date"
                    required
                    value={formState.birthDate}
                    onChange={(event) =>
                      setFormState((prev) => ({
                        ...prev,
                        birthDate: event.target.value,
                      }))
                    }
                    className="block min-h-11 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                  />
                  {calculatedAge >= 0 && (
                    <p className="mt-1 text-xs text-slate-500">
                      Idade calculada: <strong>{calculatedAge} anos</strong>
                      {calculatedAge >= 80
                        ? " • Prioridade legal 80+"
                        : calculatedAge >= 60
                          ? " • Prioridade legal 60+"
                          : isMinor
                            ? " • Responsável legal obrigatório"
                            : ""}
                    </p>
                  )}
                </div>

                <div>
                  <label
                    htmlFor="patient-phone"
                    className="mb-1 block text-sm font-semibold text-slate-800"
                  >
                    Telefone / WhatsApp *
                  </label>
                  <input
                    id="patient-phone"
                    type="tel"
                    required
                    value={formState.phone}
                    onChange={(event) =>
                      setFormState((prev) => ({ ...prev, phone: event.target.value }))
                    }
                    placeholder="(71) 99999-0000"
                    className="block min-h-11 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                  />
                  <label className="mt-1.5 inline-flex items-center gap-2 text-xs text-slate-600">
                    <input
                      type="checkbox"
                      checked={formState.phoneIsWhatsapp}
                      onChange={(event) =>
                        setFormState((prev) => ({
                          ...prev,
                          phoneIsWhatsapp: event.target.checked,
                        }))
                      }
                      className="h-4 w-4 rounded border-slate-300 text-[#1E7A84] focus:ring-[#1E7A84]"
                    />
                    Este número possui WhatsApp
                  </label>
                </div>

                <div>
                  <label
                    htmlFor="patient-biological-sex"
                    className="mb-1 block text-sm font-semibold text-slate-800"
                  >
                    Sexo Biológico *
                  </label>
                  <select
                    id="patient-biological-sex"
                    value={formState.biologicalSex}
                    onChange={(event) => {
                      const next = event.target.value;
                      if ((BIOLOGICAL_SEXES as readonly string[]).includes(next)) {
                        setFormState((prev) => ({
                          ...prev,
                          biologicalSex: next as BiologicalSex,
                        }));
                      }
                    }}
                    className="block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                  >
                    {BIOLOGICAL_SEXES.map((sex) => (
                      <option key={sex} value={sex}>
                        {BIOLOGICAL_SEX_LABELS[sex]}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="patient-race-color"
                    className="mb-1 block text-sm font-semibold text-slate-800"
                  >
                    Raça / Cor (e-SUS)
                  </label>
                  <select
                    id="patient-race-color"
                    value={formState.raceColor}
                    onChange={(event) => {
                      const next = event.target.value;
                      if ((RACE_COLORS as readonly string[]).includes(next)) {
                        setFormState((prev) => ({
                          ...prev,
                          raceColor: next as RaceColor,
                        }));
                      }
                    }}
                    className="block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                  >
                    {RACE_COLORS.map((race) => (
                      <option key={race} value={race}>
                        {RACE_COLOR_LABELS[race]}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="sm:col-span-2">
                  <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
                    <label
                      htmlFor="patient-mother-name"
                      className="text-sm font-semibold text-slate-800"
                    >
                      Nome da Mãe {formState.motherNameUnknown ? "" : "*"}
                    </label>
                    <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-600">
                      <input
                        type="checkbox"
                        checked={formState.motherNameUnknown}
                        onChange={(event) =>
                          setFormState((prev) => ({
                            ...prev,
                            motherNameUnknown: event.target.checked,
                            motherName: event.target.checked ? "" : prev.motherName,
                          }))
                        }
                        className="h-4 w-4 rounded border-slate-300 text-[#1E7A84] focus:ring-[#1E7A84]"
                      />
                      Nome da mãe desconhecido
                    </label>
                  </div>
                  <input
                    id="patient-mother-name"
                    type="text"
                    disabled={formState.motherNameUnknown}
                    required={!formState.motherNameUnknown}
                    value={formState.motherName}
                    onChange={(event) =>
                      setFormState((prev) => ({
                        ...prev,
                        motherName: event.target.value,
                      }))
                    }
                    placeholder={
                      formState.motherNameUnknown
                        ? "Marcado como desconhecido"
                        : "Nome completo da mãe"
                    }
                    className="block min-h-11 w-full rounded-lg border border-slate-300 px-3.5 py-2 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20 disabled:bg-slate-100 disabled:text-slate-500"
                  />
                </div>
              </div>

              {isMinor && (
                <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-4 space-y-3">
                  <div>
                    <h3 className="text-sm font-bold text-sky-950">
                      Responsável Legal (Obrigatório para menores de 18 anos)
                    </h3>
                    <p className="text-xs text-sky-800">
                      Informe o nome e o vínculo do responsável legal do(a) paciente.
                    </p>
                  </div>
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="patient-guardian-name"
                        className="mb-1 block text-sm font-semibold text-slate-800"
                      >
                        Nome do Responsável *
                      </label>
                      <input
                        id="patient-guardian-name"
                        type="text"
                        required
                        value={formState.guardianName}
                        onChange={(event) =>
                          setFormState((prev) => ({
                            ...prev,
                            guardianName: event.target.value,
                          }))
                        }
                        placeholder="Nome completo do responsável"
                        className="block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="patient-guardian-relationship"
                        className="mb-1 block text-sm font-semibold text-slate-800"
                      >
                        Vínculo *
                      </label>
                      <input
                        id="patient-guardian-relationship"
                        type="text"
                        list="guardian-relationship-options"
                        required
                        value={formState.guardianRelationship}
                        onChange={(event) =>
                          setFormState((prev) => ({
                            ...prev,
                            guardianRelationship: event.target.value,
                          }))
                        }
                        placeholder="Ex.: Mãe, Pai, Tutor legal"
                        className="block min-h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                      />
                      <datalist id="guardian-relationship-options">
                        {GUARDIAN_RELATIONSHIP_SUGGESTIONS.map((item) => (
                          <option key={item} value={item} />
                        ))}
                      </datalist>
                    </div>
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-3 border-t border-[#C3E7EC] pt-4">
                <button
                  type="button"
                  onClick={closeNewPatientModal}
                  disabled={isSubmitting}
                  className="inline-flex min-h-10 items-center rounded-lg border border-[#C3E7EC] bg-white px-4 py-2 text-sm font-semibold text-[#263547] hover:bg-[#E6F6F8]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="inline-flex min-h-10 items-center rounded-lg bg-[#263547] px-5 py-2 text-sm font-semibold text-white shadow-xs hover:bg-[#1B2735] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isSubmitting ? "Salvando..." : "Salvar Paciente"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </section>
  );
}
