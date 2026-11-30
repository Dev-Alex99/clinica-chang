"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { z } from "zod";
import { BIOLOGICAL_SEXES, RACE_COLORS } from "@/db/schema/enums";
import type { BiologicalSex, RaceColor } from "@/db/schema/enums";
import {
  BRAZILIAN_UFS,
  calculateAgeYears,
  isMinorBirthDate,
} from "@/lib/patients/patient-schemas";
import { formatCns, formatCpf, stripNonDigits } from "@/lib/validators/br";
import {
  BIOLOGICAL_SEX_LABELS,
  formatIsoDateToBr,
  formatPhoneBr,
  getPatientDisplayName,
  parseApiError,
  patientDetailResponseSchema,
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
  email: string;
  addressCep: string;
  addressStreet: string;
  addressNumber: string;
  addressNeighborhood: string;
  addressCity: string;
  addressUf: string;
  guardianName: string;
  guardianRelationship: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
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
  email: "",
  addressCep: "",
  addressStreet: "",
  addressNumber: "",
  addressNeighborhood: "",
  addressCity: "",
  addressUf: "BA",
  guardianName: "",
  guardianRelationship: "",
  emergencyContactName: "",
  emergencyContactPhone: "",
};

const GUARDIAN_RELATIONSHIP_SUGGESTIONS = [
  "Mãe",
  "Pai",
  "Avó / Avô",
  "Tutor(a) Legal",
  "Outro Responsável",
] as const;

const onboardingLinkCreatedResponseSchema = z.object({
  data: z.object({
    id: z.string(),
    token: z.string(),
    path: z.string(),
    expectedName: z.string().nullable(),
    expectedPhone: z.string().nullable(),
    expiresAt: z.string(),
  }),
});

type GeneratedOnboardingLink = z.infer<typeof onboardingLinkCreatedResponseSchema>["data"];

const viaCepLookupResponseSchema = z.object({
  cep: z.string(),
  street: z.string(),
  neighborhood: z.string(),
  city: z.string(),
  uf: z.string(),
  ibgeCode: z.string().optional(),
});

function buildWhatsAppBrazilDigits(rawPhone: string): string {
  const digits = stripNonDigits(rawPhone);
  if (digits.length === 10 || digits.length === 11) {
    return `55${digits}`;
  }
  return digits;
}

function LinkIcon() {
  return (
    <svg
      aria-hidden="true"
      className="h-3.5 w-3.5"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </svg>
  );
}

function CopyIcon() {
  return (
    <svg
      aria-hidden="true"
      className="h-3.5 w-3.5"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <rect x="9" y="9" width="13" height="13" rx="2" ry="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

function WhatsAppIcon() {
  return (
    <svg
      aria-hidden="true"
      className="h-3.5 w-3.5"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg
      aria-hidden="true"
      className="h-4 w-4"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </svg>
  );
}

function ChevronIcon({ expanded }: { readonly expanded: boolean }) {
  return (
    <svg
      aria-hidden="true"
      className={`h-4 w-4 transition-transform ${expanded ? "rotate-180" : ""}`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <polyline points="6 9 12 15 18 9" />
    </svg>
  );
}

export function PatientPanel() {
  const [searchQuery, setSearchQuery] = useState("");
  const [patients, setPatients] = useState<PatientListItemDto[]>([]);
  const [totalPatients, setTotalPatients] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingPatientId, setEditingPatientId] = useState<string | null>(null);
  const [loadingEditId, setLoadingEditId] = useState<string | null>(null);
  const [showExtendedFields, setShowExtendedFields] = useState(false);
  const [formState, setFormState] = useState<PatientFormState>(INITIAL_FORM_STATE);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [submitFieldErrors, setSubmitFieldErrors] = useState<readonly string[]>([]);
  const [duplicateField, setDuplicateField] = useState<string | null>(null);
  const [successBanner, setSuccessBanner] = useState<string | null>(null);

  // ViaCEP auto-lookup state
  const [isLookingUpCep, setIsLookingUpCep] = useState(false);
  const [cepStatus, setCepStatus] = useState<{
    readonly tone: "success" | "error";
    readonly text: string;
  } | null>(null);
  const lastLookedUpCepRef = useRef<string>("");

  // One-time Pre-Registration Link modal state
  const [isLinkModalOpen, setIsLinkModalOpen] = useState(false);
  const [linkExpectedName, setLinkExpectedName] = useState("");
  const [linkExpectedPhone, setLinkExpectedPhone] = useState("");
  const [isGeneratingLink, setIsGeneratingLink] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);
  const [generatedLink, setGeneratedLink] = useState<GeneratedOnboardingLink | null>(null);
  const [linkCopied, setLinkCopied] = useState(false);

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

  const lookupCepAddress = useCallback(async (rawCep: string): Promise<void> => {
    const digits = stripNonDigits(rawCep);
    if (digits.length !== 8 || lastLookedUpCepRef.current === digits) {
      return;
    }

    lastLookedUpCepRef.current = digits;
    setIsLookingUpCep(true);
    setCepStatus(null);

    try {
      const response = await fetch(`/api/public/cep/${digits}`, {
        cache: "no-store",
      });

      let rawBody: unknown = null;
      try {
        rawBody = await response.json();
      } catch {
        rawBody = null;
      }

      if (!response.ok) {
        const parsedErr = parseApiError(rawBody, "CEP não encontrado.");
        setCepStatus({ tone: "error", text: parsedErr.message });
        return;
      }

      const parsed = viaCepLookupResponseSchema.safeParse(rawBody);
      if (!parsed.success) {
        setCepStatus({ tone: "error", text: "Não foi possível interpretar o CEP." });
        return;
      }

      const data = parsed.data;
      const validUf = (BRAZILIAN_UFS as readonly string[]).includes(data.uf)
        ? data.uf
        : "";

      setFormState((prev) => ({
        ...prev,
        addressStreet: data.street.length > 0 ? data.street : prev.addressStreet,
        addressNeighborhood:
          data.neighborhood.length > 0 ? data.neighborhood : prev.addressNeighborhood,
        addressCity: data.city.length > 0 ? data.city : prev.addressCity,
        addressUf: validUf.length > 0 ? validUf : prev.addressUf,
      }));
      setCepStatus({ tone: "success", text: "Endereço preenchido automaticamente." });
    } catch {
      setCepStatus({ tone: "error", text: "Erro ao consultar o CEP." });
    } finally {
      setIsLookingUpCep(false);
    }
  }, []);

  function openLinkModal(): void {
    setLinkExpectedName("");
    setLinkExpectedPhone("");
    setLinkError(null);
    setGeneratedLink(null);
    setLinkCopied(false);
    setIsLinkModalOpen(true);
  }

  function closeLinkModal(): void {
    if (isGeneratingLink) {
      return;
    }
    setIsLinkModalOpen(false);
  }

  async function handleGenerateOnboardingLink(
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    if (isGeneratingLink) {
      return;
    }
    setLinkError(null);
    setLinkCopied(false);
    setIsGeneratingLink(true);

    try {
      const trimmedName = linkExpectedName.trim();
      const trimmedPhone = linkExpectedPhone.trim();
      const body: Record<string, string> = {};
      if (trimmedName.length > 0) {
        body.expectedName = trimmedName;
      }
      if (trimmedPhone.length > 0) {
        body.expectedPhone = trimmedPhone;
      }

      const response = await fetch("/api/v1/onboarding-links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(body),
      });

      let rawBody: unknown = null;
      try {
        rawBody = await response.json();
      } catch {
        rawBody = null;
      }

      if (!response.ok) {
        const parsedErr = parseApiError(
          rawBody,
          "Não foi possível gerar o link de pré-cadastro.",
        );
        setLinkError(parsedErr.fieldMessages[0] ?? parsedErr.message);
        return;
      }

      const parsed = onboardingLinkCreatedResponseSchema.safeParse(rawBody);
      if (!parsed.success) {
        setLinkError("Resposta inesperada ao gerar o link de pré-cadastro.");
        return;
      }

      setGeneratedLink(parsed.data.data);
    } catch {
      setLinkError("Erro de conexão ao gerar o link de pré-cadastro.");
    } finally {
      setIsGeneratingLink(false);
    }
  }

  function getGeneratedOnboardingUrl(): string {
    if (generatedLink === null) {
      return "";
    }
    if (typeof window === "undefined") {
      return generatedLink.path;
    }
    return `${window.location.origin}${generatedLink.path}`;
  }

  async function handleCopyOnboardingLink(): Promise<void> {
    const url = getGeneratedOnboardingUrl();
    if (url.length === 0) {
      return;
    }
    try {
      await navigator.clipboard.writeText(url);
      setLinkCopied(true);
    } catch {
      setLinkError("Não foi possível copiar automaticamente. Selecione e copie o link acima.");
    }
  }

  function getOnboardingWhatsAppHref(): string {
    const url = getGeneratedOnboardingUrl();
    const name = generatedLink?.expectedName?.trim() ?? "";
    const greeting = name.length > 0 ? `Olá, ${name}!` : "Olá!";
    const message = `${greeting} Tudo bem? Para agilizar seu atendimento na Clínica Chang, preencha seu pré-cadastro pelo link seguro abaixo:\n${url}\n\nO link é de uso único e válido por 24 horas.`;
    const digits = buildWhatsAppBrazilDigits(
      generatedLink?.expectedPhone ?? linkExpectedPhone,
    );
    return digits.length >= 10
      ? `https://wa.me/${digits}?text=${encodeURIComponent(message)}`
      : `https://wa.me/?text=${encodeURIComponent(message)}`;
  }

  function openNewPatientModal(): void {
    setEditingPatientId(null);
    setFormState(INITIAL_FORM_STATE);
    setShowExtendedFields(false);
    setSubmitError(null);
    setSubmitFieldErrors([]);
    setDuplicateField(null);
    setCepStatus(null);
    lastLookedUpCepRef.current = "";
    setIsModalOpen(true);
  }

  async function openEditPatientModal(patientId: string): Promise<void> {
    if (loadingEditId !== null) {
      return;
    }
    setLoadError(null);
    setLoadingEditId(patientId);

    try {
      const response = await fetch(`/api/v1/patients/${patientId}`, {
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
        const parsedErr = parseApiError(
          rawBody,
          "Não foi possível carregar os dados do paciente.",
        );
        setLoadError(parsedErr.message);
        return;
      }

      const parsed = patientDetailResponseSchema.safeParse(rawBody);
      if (!parsed.success) {
        setLoadError("Formato inesperado ao abrir o cadastro do paciente.");
        return;
      }

      const detail = parsed.data.data;
      const hasExtendedData =
        (detail.email !== null && detail.email.length > 0) ||
        (detail.addressCep !== null && detail.addressCep.length > 0) ||
        (detail.addressStreet !== null && detail.addressStreet.length > 0) ||
        (detail.addressNeighborhood !== null && detail.addressNeighborhood.length > 0) ||
        (detail.addressCity !== null && detail.addressCity.length > 0) ||
        (detail.emergencyContactName !== null &&
          detail.emergencyContactName.length > 0) ||
        (detail.emergencyContactPhone !== null &&
          detail.emergencyContactPhone.length > 0);

      setEditingPatientId(detail.id);
      setFormState({
        fullName: detail.fullName,
        socialName: detail.socialName ?? "",
        cpf: detail.cpf !== null ? formatCpf(detail.cpf) : "",
        cns: detail.cns !== null ? formatCns(detail.cns) : "",
        birthDate: detail.birthDate,
        biologicalSex: detail.biologicalSex,
        raceColor: detail.raceColor,
        motherName: detail.motherName ?? "",
        motherNameUnknown: detail.motherName === null || detail.motherName.trim().length === 0,
        phone: formatPhoneBr(detail.phone),
        phoneIsWhatsapp: detail.phoneIsWhatsapp,
        email: detail.email ?? "",
        addressCep: detail.addressCep ?? "",
        addressStreet: detail.addressStreet ?? "",
        addressNumber: detail.addressNumber ?? "",
        addressNeighborhood: detail.addressNeighborhood ?? "",
        addressCity: detail.addressCity ?? "",
        addressUf: detail.addressUf ?? "BA",
        guardianName: detail.guardianName ?? "",
        guardianRelationship: detail.guardianRelationship ?? "",
        emergencyContactName: detail.emergencyContactName ?? "",
        emergencyContactPhone:
          detail.emergencyContactPhone !== null
            ? formatPhoneBr(detail.emergencyContactPhone)
            : "",
      });
      setShowExtendedFields(hasExtendedData);
      setSubmitError(null);
      setSubmitFieldErrors([]);
      setDuplicateField(null);
      setCepStatus(null);
      lastLookedUpCepRef.current = stripNonDigits(detail.addressCep ?? "");
      setIsModalOpen(true);
    } catch {
      setLoadError("Erro de conexão ao abrir o cadastro do paciente.");
    } finally {
      setLoadingEditId(null);
    }
  }

  function closePatientModal(): void {
    if (isSubmitting) {
      return;
    }
    setIsModalOpen(false);
    setEditingPatientId(null);
  }

  async function handleSavePatient(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setSubmitError(null);
    setSubmitFieldErrors([]);
    setDuplicateField(null);
    setIsSubmitting(true);

    const isEditing = editingPatientId !== null;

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
        email: formState.email.trim().length > 0 ? formState.email.trim() : null,
        addressCep:
          formState.addressCep.trim().length > 0 ? formState.addressCep.trim() : null,
        addressStreet:
          formState.addressStreet.trim().length > 0
            ? formState.addressStreet.trim()
            : null,
        addressNumber:
          formState.addressNumber.trim().length > 0
            ? formState.addressNumber.trim()
            : null,
        addressNeighborhood:
          formState.addressNeighborhood.trim().length > 0
            ? formState.addressNeighborhood.trim()
            : null,
        addressCity:
          formState.addressCity.trim().length > 0 ? formState.addressCity.trim() : null,
        addressUf:
          formState.addressUf.trim().length > 0 ? formState.addressUf.trim() : null,
        emergencyContactName:
          formState.emergencyContactName.trim().length > 0
            ? formState.emergencyContactName.trim()
            : null,
        emergencyContactPhone:
          formState.emergencyContactPhone.trim().length > 0
            ? formState.emergencyContactPhone.trim()
            : null,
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

      const url = isEditing
        ? `/api/v1/patients/${editingPatientId}`
        : "/api/v1/patients";
      const method = isEditing ? "PATCH" : "POST";

      const response = await fetch(url, {
        method,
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
        const parsedErr = parseApiError(
          rawBody,
          isEditing
            ? "Não foi possível atualizar o cadastro do paciente."
            : "Não foi possível cadastrar o paciente.",
        );
        if (response.status === 409) {
          setDuplicateField(parsedErr.field ?? "cpf");
          setSubmitError(parsedErr.message);
        } else {
          setSubmitError(parsedErr.message);
          setSubmitFieldErrors(parsedErr.fieldMessages);
        }
        return;
      }

      const savedName =
        formState.socialName.trim().length > 0
          ? formState.socialName.trim()
          : formState.fullName.trim();

      setIsModalOpen(false);
      setEditingPatientId(null);
      setSuccessBanner(
        isEditing
          ? `Cadastro de "${savedName}" atualizado com sucesso.`
          : `Paciente "${savedName}" cadastrado(a) com sucesso.`,
      );
      await fetchPatients(searchQuery);
    } catch {
      setSubmitError("Erro de conexão ao salvar o cadastro do paciente.");
    } finally {
      setIsSubmitting(false);
    }
  }

  return (
    <section aria-label="Busca e cadastro de pacientes" className="space-y-3.5">
      {/* Single compact toolbar row */}
      <div className="flex flex-wrap items-center gap-2.5 rounded-xl border border-[#C3E7EC] bg-white px-3.5 py-2.5 shadow-xs">
        <search aria-label="Buscar pacientes" className="relative min-w-56 flex-1">
          <label htmlFor="patient-search-input" className="sr-only">
            Buscar paciente por CPF, CNS, nome, nome social ou telefone
          </label>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-slate-400"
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
            enterKeyHint="search"
            autoCorrect="off"
            spellCheck={false}
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder="Buscar por CPF, CNS, nome, nome social ou telefone..."
            className="block h-9 w-full rounded-lg border border-slate-300 bg-white pl-9 pr-3 text-sm text-[#263547] placeholder:text-slate-400 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
          />
        </search>

        <span className="inline-flex h-9 shrink-0 items-center rounded-lg bg-[#E6F6F8]/70 px-2.5 text-xs font-semibold tabular-nums text-[#1E7A84]">
          {isLoading
            ? "Buscando..."
            : `${patients.length} de ${totalPatients} registro(s)`}
        </span>

        <button
          type="button"
          onClick={openLinkModal}
          className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg border border-[#C3E7EC] bg-[#E6F6F8] px-3 text-sm font-semibold text-[#263547] transition-colors hover:bg-[#D5EFF3] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] focus-visible:ring-offset-1"
        >
          <LinkIcon />
          <span>Link Pré-Cadastro</span>
        </button>

        <button
          type="button"
          onClick={openNewPatientModal}
          className="inline-flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-lg bg-[#263547] px-3.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#1B2735] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] focus-visible:ring-offset-1"
        >
          <span aria-hidden="true">+</span>
          <span>Novo Paciente</span>
        </button>
      </div>

      {successBanner !== null && (
        <div
          role="status"
          className="flex items-center justify-between gap-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-sm font-medium text-emerald-900"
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
          className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-800"
        >
          {loadError}
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-[#C3E7EC] bg-white shadow-xs">
        {isLoading && patients.length === 0 ? (
          <div className="px-4 py-10 text-center text-sm text-slate-500">
            Carregando lista de pacientes...
          </div>
        ) : patients.length === 0 ? (
          <div className="px-4 py-10 text-center">
            <p className="text-sm font-medium text-slate-700">
              Nenhum paciente encontrado para o filtro informado.
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Verifique CPF, CNS ou nome, ou clique em &ldquo;Novo Paciente&rdquo; para cadastrar.
            </p>
          </div>
        ) : (
          <>
            {/* Dense Desktop Table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full border-collapse text-left text-sm">
                <caption className="sr-only">Lista de pacientes cadastrados</caption>
                <thead>
                  <tr className="border-b border-[#C3E7EC] bg-[#E6F6F8]/60 text-xs font-semibold uppercase tracking-wide text-[#263547]">
                    <th scope="col" className="px-4 py-2.5">
                      Paciente / Idade
                    </th>
                    <th scope="col" className="px-3 py-2.5">
                      CPF / CNS
                    </th>
                    <th scope="col" className="px-3 py-2.5">
                      Nascimento / Sexo
                    </th>
                    <th scope="col" className="px-3 py-2.5">
                      Telefone
                    </th>
                    <th scope="col" className="px-3 py-2.5">
                      Cidade
                    </th>
                    <th scope="col" className="px-4 py-2.5 text-right">
                      Ações
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {patients.map((patient) => {
                    const displayName = getPatientDisplayName(patient);
                    const age = calculateAgeYears(patient.birthDate);
                    const hasSocialName =
                      patient.socialName !== null && patient.socialName.trim().length > 0;
                    const isOpeningEdit = loadingEditId === patient.id;

                    return (
                      <tr
                        key={patient.id}
                        className="content-auto-row transition-colors hover:bg-[#E6F6F8]/35"
                      >
                        <td className="px-4 py-2.5 align-middle">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-semibold text-[#263547]">
                              {displayName}
                            </span>
                            {age >= 0 && (
                              <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium tabular-nums text-slate-700">
                                {age} {age === 1 ? "ano" : "anos"}
                              </span>
                            )}
                            {age >= 80 && (
                              <span className="inline-flex rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-900">
                                80+
                              </span>
                            )}
                            {age >= 60 && age < 80 && (
                              <span className="inline-flex rounded-full border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800">
                                60+
                              </span>
                            )}
                            {age >= 0 && age < 18 && (
                              <span className="inline-flex rounded-full border border-sky-200 bg-sky-50 px-2 py-0.5 text-[11px] font-semibold text-sky-800">
                                Menor
                              </span>
                            )}
                          </div>
                          {hasSocialName && (
                            <p className="text-[11px] text-slate-500">
                              Civil: {patient.fullName}
                            </p>
                          )}
                        </td>

                        <td className="px-3 py-2.5 align-middle text-xs tabular-nums text-slate-700">
                          {patient.cpf !== null ? (
                            <div>{formatCpf(patient.cpf)}</div>
                          ) : (
                            <div className="text-slate-400">—</div>
                          )}
                          {patient.cns !== null && (
                            <div className="text-[11px] text-slate-500">
                              CNS {formatCns(patient.cns)}
                            </div>
                          )}
                        </td>

                        <td className="px-3 py-2.5 align-middle text-xs text-slate-700">
                          <div className="tabular-nums">
                            {formatIsoDateToBr(patient.birthDate)}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {BIOLOGICAL_SEX_LABELS[patient.biologicalSex]}
                          </div>
                        </td>

                        <td className="px-3 py-2.5 align-middle text-xs tabular-nums text-slate-800">
                          <div className="flex items-center gap-1.5">
                            <span className="font-medium">
                              {formatPhoneBr(patient.phone)}
                            </span>
                            {patient.phoneIsWhatsapp && (
                              <span className="inline-flex rounded-full bg-emerald-50 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700">
                                WhatsApp
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="px-3 py-2.5 align-middle text-xs text-slate-600">
                          {patient.addressCity !== null
                            ? `${patient.addressCity}${patient.addressUf !== null ? `/${patient.addressUf}` : ""}`
                            : "—"}
                        </td>

                        <td className="px-4 py-2.5 text-right align-middle">
                          <button
                            type="button"
                            disabled={loadingEditId !== null}
                            aria-label={`Editar ${displayName}`}
                            onClick={() => {
                              void openEditPatientModal(patient.id);
                            }}
                            className="inline-flex h-8 items-center rounded-lg border border-[#C3E7EC] bg-[#E6F6F8] px-3 text-xs font-semibold text-[#263547] transition-colors hover:bg-[#D5EFF3] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] disabled:opacity-60"
                          >
                            {isOpeningEdit ? "Abrindo..." : "Editar"}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Fallback */}
            <div className="divide-y divide-slate-100 md:hidden">
              {patients.map((patient) => {
                const displayName = getPatientDisplayName(patient);
                const age = calculateAgeYears(patient.birthDate);
                const hasSocialName =
                  patient.socialName !== null && patient.socialName.trim().length > 0;
                const isOpeningEdit = loadingEditId === patient.id;

                return (
                  <article
                    key={patient.id}
                    className="content-auto-row space-y-2 px-4 py-3 transition-colors hover:bg-[#E6F6F8]/35"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <h3 className="text-sm font-semibold text-[#263547]">
                            {displayName}
                          </h3>
                          {age >= 0 && (
                            <span className="inline-flex rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-medium tabular-nums text-slate-700">
                              {age} {age === 1 ? "ano" : "anos"}
                            </span>
                          )}
                        </div>
                        {hasSocialName && (
                          <p className="text-[11px] text-slate-500">
                            Civil: {patient.fullName}
                          </p>
                        )}
                      </div>

                      <button
                        type="button"
                        disabled={loadingEditId !== null}
                        aria-label={`Editar ${displayName}`}
                        onClick={() => {
                          void openEditPatientModal(patient.id);
                        }}
                        className="inline-flex h-8 shrink-0 items-center rounded-lg border border-[#C3E7EC] bg-[#E6F6F8] px-2.5 text-xs font-semibold text-[#263547] hover:bg-[#D5EFF3] disabled:opacity-60"
                      >
                        {isOpeningEdit ? "Abrindo..." : "Editar"}
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs tabular-nums text-slate-600">
                      <span>{formatIsoDateToBr(patient.birthDate)}</span>
                      <span>{BIOLOGICAL_SEX_LABELS[patient.biologicalSex]}</span>
                      {patient.cpf !== null && <span>CPF {formatCpf(patient.cpf)}</span>}
                      <span>{formatPhoneBr(patient.phone)}</span>
                      {patient.addressCity !== null && (
                        <span>
                          {patient.addressCity}
                          {patient.addressUf !== null ? `/${patient.addressUf}` : ""}
                        </span>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          </>
        )}
      </div>

      {/* Modal: Novo / Editar Paciente */}
      {isModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="patient-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
        >
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-[#C3E7EC] bg-white shadow-xl">
            <div className="sticky top-0 z-10 flex items-center justify-between border-b border-[#C3E7EC] bg-[#E6F6F8]/60 px-5 py-3.5">
              <div>
                <h2
                  id="patient-modal-title"
                  className="text-base font-bold text-[#263547]"
                >
                  {editingPatientId !== null ? "Editar Paciente" : "Novo Paciente"}
                </h2>
                <p className="text-xs text-slate-600">
                  {editingPatientId !== null
                    ? "Atualize os dados de identificação, endereço e contato de emergência."
                    : "Preencha os dados essenciais de identificação do paciente."}
                </p>
              </div>
              <button
                type="button"
                onClick={closePatientModal}
                disabled={isSubmitting}
                aria-label="Fechar formulário"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#263547]/70 hover:bg-[#E6F6F8] hover:text-[#263547]"
              >
                <CloseIcon />
              </button>
            </div>

            <form
              onSubmit={(event) => {
                void handleSavePatient(event);
              }}
              className="space-y-4 p-5"
              noValidate
            >
              {submitError !== null && (
                <div
                  role="alert"
                  className={`rounded-xl border px-3.5 py-2.5 text-sm ${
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

              <div className="grid gap-3.5 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label
                    htmlFor="patient-full-name"
                    className="mb-1 block text-xs font-semibold text-slate-800"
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
                    className="block h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label
                    htmlFor="patient-social-name"
                    className="mb-1 block text-xs font-semibold text-slate-800"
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
                    className="block h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                  />
                </div>

                <div>
                  <label
                    htmlFor="patient-cpf"
                    className="mb-1 block text-xs font-semibold text-slate-800"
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
                    className={`block h-10 w-full rounded-lg border px-3 text-sm tabular-nums text-slate-900 focus:outline-none focus:ring-2 ${
                      duplicateField === "cpf"
                        ? "border-amber-500 bg-amber-50/40 focus:border-amber-600 focus:ring-amber-500/20"
                        : "border-slate-300 focus:border-[#1E7A84] focus:ring-[#1E7A84]/20"
                    }`}
                  />
                </div>

                <div>
                  <label
                    htmlFor="patient-cns"
                    className="mb-1 block text-xs font-semibold text-slate-800"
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
                    className={`block h-10 w-full rounded-lg border px-3 text-sm tabular-nums text-slate-900 focus:outline-none focus:ring-2 ${
                      duplicateField === "cns"
                        ? "border-amber-500 bg-amber-50/40 focus:border-amber-600 focus:ring-amber-500/20"
                        : "border-slate-300 focus:border-[#1E7A84] focus:ring-[#1E7A84]/20"
                    }`}
                  />
                </div>

                <div>
                  <label
                    htmlFor="patient-birth-date"
                    className="mb-1 block text-xs font-semibold text-slate-800"
                  >
                    Data de Nascimento *
                  </label>
                  <input
                    id="patient-birth-date"
                    type="date"
                    autoComplete="bday"
                    required
                    value={formState.birthDate}
                    onChange={(event) =>
                      setFormState((prev) => ({
                        ...prev,
                        birthDate: event.target.value,
                      }))
                    }
                    className="block h-10 w-full rounded-lg border border-slate-300 px-3 text-sm tabular-nums text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                  />
                  {calculatedAge >= 0 && (
                    <p className="mt-1 text-[11px] text-slate-500">
                      Idade: <strong className="tabular-nums">{calculatedAge} anos</strong>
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
                    className="mb-1 block text-xs font-semibold text-slate-800"
                  >
                    Telefone / WhatsApp *
                  </label>
                  <input
                    id="patient-phone"
                    type="tel"
                    inputMode="numeric"
                    required
                    value={formState.phone}
                    onChange={(event) =>
                      setFormState((prev) => ({ ...prev, phone: event.target.value }))
                    }
                    placeholder="(71) 99999-0000"
                    className="block h-10 w-full rounded-lg border border-slate-300 px-3 text-sm tabular-nums text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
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
                    className="mb-1 block text-xs font-semibold text-slate-800"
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
                    className="block h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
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
                    className="mb-1 block text-xs font-semibold text-slate-800"
                  >
                    Raça / Cor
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
                    className="block h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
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
                      className="text-xs font-semibold text-slate-800"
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
                    className="block h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20 disabled:bg-slate-100 disabled:text-slate-500"
                  />
                </div>
              </div>

              {isMinor && (
                <div className="space-y-3 rounded-xl border border-sky-200 bg-sky-50/70 p-3.5">
                  <div>
                    <h3 className="text-xs font-bold text-sky-950">
                      Responsável Legal (Obrigatório para menores de 18 anos)
                    </h3>
                    <p className="text-[11px] text-sky-800">
                      Informe o nome e o vínculo do responsável legal do(a) paciente.
                    </p>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label
                        htmlFor="patient-guardian-name"
                        className="mb-1 block text-xs font-semibold text-slate-800"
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
                        className="block h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                      />
                    </div>
                    <div>
                      <label
                        htmlFor="patient-guardian-relationship"
                        className="mb-1 block text-xs font-semibold text-slate-800"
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
                        className="block h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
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

              {/* Collapsible Address, Email & Emergency Contact Section */}
              <div className="overflow-hidden rounded-xl border border-[#C3E7EC] bg-slate-50/50">
                <button
                  type="button"
                  aria-expanded={showExtendedFields}
                  onClick={() => setShowExtendedFields((prev) => !prev)}
                  className="flex w-full items-center justify-between px-3.5 py-2.5 text-left text-xs font-bold text-[#263547] transition-colors hover:bg-[#E6F6F8]/60"
                >
                  <span>Endereço, E-mail e Contato de Emergência (opcional)</span>
                  <span className="inline-flex items-center gap-1 font-semibold text-[#1E7A84]">
                    <span>{showExtendedFields ? "Ocultar" : "Expandir"}</span>
                    <ChevronIcon expanded={showExtendedFields} />
                  </span>
                </button>

                {showExtendedFields && (
                  <div className="grid gap-3 border-t border-[#C3E7EC]/80 bg-white p-3.5 sm:grid-cols-2">
                    <div className="sm:col-span-2">
                      <label
                        htmlFor="patient-email"
                        className="mb-1 block text-xs font-semibold text-slate-800"
                      >
                        E-mail
                      </label>
                      <input
                        id="patient-email"
                        type="email"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        value={formState.email}
                        onChange={(event) =>
                          setFormState((prev) => ({
                            ...prev,
                            email: event.target.value,
                          }))
                        }
                        placeholder="paciente@exemplo.com.br"
                        className="block h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                      />
                    </div>

                    <div>
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <label
                          htmlFor="patient-cep"
                          className="block text-xs font-semibold text-slate-800"
                        >
                          CEP
                        </label>
                        {isLookingUpCep && (
                          <span className="text-[11px] font-medium text-[#1E7A84]">
                            Buscando CEP...
                          </span>
                        )}
                      </div>
                      <input
                        id="patient-cep"
                        type="text"
                        inputMode="numeric"
                        value={formState.addressCep}
                        onChange={(event) => {
                          const nextValue = event.target.value;
                          setFormState((prev) => ({
                            ...prev,
                            addressCep: nextValue,
                          }));
                          setCepStatus(null);
                          const digits = stripNonDigits(nextValue);
                          if (digits.length < 8) {
                            lastLookedUpCepRef.current = "";
                          } else if (digits.length === 8) {
                            void lookupCepAddress(nextValue);
                          }
                        }}
                        onBlur={() => {
                          void lookupCepAddress(formState.addressCep);
                        }}
                        placeholder="40000-000"
                        className="block h-10 w-full rounded-lg border border-slate-300 px-3 text-sm tabular-nums text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                      />
                      {cepStatus !== null && (
                        <p
                          className={`mt-1 text-[11px] font-medium ${
                            cepStatus.tone === "success"
                              ? "text-[#1E7A84]"
                              : "text-amber-800"
                          }`}
                        >
                          {cepStatus.text}
                        </p>
                      )}
                    </div>

                    <div>
                      <label
                        htmlFor="patient-street"
                        className="mb-1 block text-xs font-semibold text-slate-800"
                      >
                        Logradouro
                      </label>
                      <input
                        id="patient-street"
                        type="text"
                        value={formState.addressStreet}
                        onChange={(event) =>
                          setFormState((prev) => ({
                            ...prev,
                            addressStreet: event.target.value,
                          }))
                        }
                        placeholder="Rua, Avenida..."
                        className="block h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="patient-number"
                        className="mb-1 block text-xs font-semibold text-slate-800"
                      >
                        Número
                      </label>
                      <input
                        id="patient-number"
                        type="text"
                        value={formState.addressNumber}
                        onChange={(event) =>
                          setFormState((prev) => ({
                            ...prev,
                            addressNumber: event.target.value,
                          }))
                        }
                        placeholder="Ex.: 120 ou S/N"
                        className="block h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="patient-neighborhood"
                        className="mb-1 block text-xs font-semibold text-slate-800"
                      >
                        Bairro
                      </label>
                      <input
                        id="patient-neighborhood"
                        type="text"
                        value={formState.addressNeighborhood}
                        onChange={(event) =>
                          setFormState((prev) => ({
                            ...prev,
                            addressNeighborhood: event.target.value,
                          }))
                        }
                        placeholder="Ex.: Itaigara"
                        className="block h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="patient-city"
                        className="mb-1 block text-xs font-semibold text-slate-800"
                      >
                        Município
                      </label>
                      <input
                        id="patient-city"
                        type="text"
                        value={formState.addressCity}
                        onChange={(event) =>
                          setFormState((prev) => ({
                            ...prev,
                            addressCity: event.target.value,
                          }))
                        }
                        placeholder="Ex.: Salvador"
                        className="block h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="patient-uf"
                        className="mb-1 block text-xs font-semibold text-slate-800"
                      >
                        UF
                      </label>
                      <select
                        id="patient-uf"
                        value={formState.addressUf}
                        onChange={(event) =>
                          setFormState((prev) => ({
                            ...prev,
                            addressUf: event.target.value,
                          }))
                        }
                        className="block h-10 w-full rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                      >
                        <option value="">Não informado</option>
                        {BRAZILIAN_UFS.map((uf) => (
                          <option key={uf} value={uf}>
                            {uf}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label
                        htmlFor="patient-emergency-name"
                        className="mb-1 block text-xs font-semibold text-slate-800"
                      >
                        Contato de Emergência
                      </label>
                      <input
                        id="patient-emergency-name"
                        type="text"
                        value={formState.emergencyContactName}
                        onChange={(event) =>
                          setFormState((prev) => ({
                            ...prev,
                            emergencyContactName: event.target.value,
                          }))
                        }
                        placeholder="Nome do familiar ou contato"
                        className="block h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="patient-emergency-phone"
                        className="mb-1 block text-xs font-semibold text-slate-800"
                      >
                        Telefone de Emergência
                      </label>
                      <input
                        id="patient-emergency-phone"
                        type="tel"
                        inputMode="numeric"
                        value={formState.emergencyContactPhone}
                        onChange={(event) =>
                          setFormState((prev) => ({
                            ...prev,
                            emergencyContactPhone: event.target.value,
                          }))
                        }
                        placeholder="(71) 99999-0000"
                        className="block h-10 w-full rounded-lg border border-slate-300 px-3 text-sm tabular-nums text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2.5 border-t border-[#C3E7EC] pt-4">
                <button
                  type="button"
                  onClick={closePatientModal}
                  disabled={isSubmitting}
                  className="inline-flex h-9 items-center rounded-lg border border-[#C3E7EC] bg-white px-4 text-sm font-semibold text-[#263547] hover:bg-[#E6F6F8]"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="inline-flex h-9 items-center rounded-lg bg-[#263547] px-4 text-sm font-semibold text-white shadow-xs hover:bg-[#1B2735] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {isSubmitting
                    ? "Salvando..."
                    : editingPatientId !== null
                      ? "Salvar Alterações"
                      : "Salvar Paciente"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {/* Modal: Link de Pré-Cadastro */}
      {isLinkModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="onboarding-link-modal-title"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[1px]"
        >
          <div className="w-full max-w-md overflow-hidden rounded-2xl border border-[#C3E7EC] bg-white shadow-xl">
            <div className="flex items-center justify-between border-b border-[#C3E7EC] bg-[#E6F6F8]/60 px-5 py-3.5">
              <div>
                <h2
                  id="onboarding-link-modal-title"
                  className="text-base font-bold text-[#263547]"
                >
                  Link de Pré-Cadastro
                </h2>
                <p className="text-xs text-slate-600">
                  Link de uso único (válido por 24h) para o paciente preencher os próprios dados.
                </p>
              </div>
              <button
                type="button"
                onClick={closeLinkModal}
                disabled={isGeneratingLink}
                aria-label="Fechar modal de pré-cadastro"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-[#263547]/70 hover:bg-[#E6F6F8] hover:text-[#263547]"
              >
                <CloseIcon />
              </button>
            </div>

            {generatedLink === null ? (
              <form
                onSubmit={(event) => {
                  void handleGenerateOnboardingLink(event);
                }}
                className="space-y-3.5 p-5"
                noValidate
              >
                {linkError !== null && (
                  <div
                    role="alert"
                    className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-800"
                  >
                    {linkError}
                  </div>
                )}

                <div>
                  <label
                    htmlFor="onboarding-expected-name"
                    className="mb-1 block text-xs font-semibold text-slate-800"
                  >
                    Nome do paciente{" "}
                    <span className="font-normal text-slate-500">(opcional)</span>
                  </label>
                  <input
                    id="onboarding-expected-name"
                    type="text"
                    value={linkExpectedName}
                    onChange={(event) => setLinkExpectedName(event.target.value)}
                    placeholder="Ex.: Ana Paula Souza"
                    className="block h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                  />
                </div>

                <div>
                  <label
                    htmlFor="onboarding-expected-phone"
                    className="mb-1 block text-xs font-semibold text-slate-800"
                  >
                    WhatsApp{" "}
                    <span className="font-normal text-slate-500">(opcional)</span>
                  </label>
                  <input
                    id="onboarding-expected-phone"
                    type="tel"
                    inputMode="numeric"
                    value={linkExpectedPhone}
                    onChange={(event) => setLinkExpectedPhone(event.target.value)}
                    placeholder="(71) 99999-0000"
                    className="block h-10 w-full rounded-lg border border-slate-300 px-3 text-sm tabular-nums text-slate-900 focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/20"
                  />
                </div>

                <div className="flex items-center justify-end gap-2 border-t border-[#C3E7EC] pt-3.5">
                  <button
                    type="button"
                    onClick={closeLinkModal}
                    disabled={isGeneratingLink}
                    className="inline-flex h-9 items-center rounded-lg border border-[#C3E7EC] bg-white px-3.5 text-sm font-semibold text-[#263547] hover:bg-[#E6F6F8]"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={isGeneratingLink}
                    className="inline-flex h-9 items-center rounded-lg bg-[#263547] px-4 text-sm font-semibold text-white shadow-xs hover:bg-[#1B2735] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] disabled:opacity-60"
                  >
                    {isGeneratingLink ? "Gerando..." : "Gerar Link"}
                  </button>
                </div>
              </form>
            ) : (
              <div className="space-y-3.5 p-5">
                {linkError !== null && (
                  <div
                    role="alert"
                    className="rounded-xl border border-amber-200 bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-900"
                  >
                    {linkError}
                  </div>
                )}

                <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs font-medium text-emerald-900">
                  Link gerado com sucesso! Envie ao paciente para agilizar o atendimento.
                </div>

                <div>
                  <label
                    htmlFor="generated-onboarding-url"
                    className="mb-1 block text-xs font-semibold text-slate-800"
                  >
                    Link de uso único
                  </label>
                  <input
                    id="generated-onboarding-url"
                    type="text"
                    readOnly
                    value={getGeneratedOnboardingUrl()}
                    onFocus={(event) => event.currentTarget.select()}
                    className="block h-10 w-full rounded-lg border border-slate-300 bg-slate-50 px-3 font-mono text-xs text-slate-800 focus:border-[#1E7A84] focus:outline-none"
                  />
                </div>

                <div className="grid gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => {
                      void handleCopyOnboardingLink();
                    }}
                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-[#C3E7EC] bg-[#E6F6F8] px-3 text-xs font-semibold text-[#263547] transition-colors hover:bg-[#D5EFF3] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84]"
                  >
                    <CopyIcon />
                    <span>{linkCopied ? "Link Copiado!" : "Copiar Link"}</span>
                  </button>

                  <a
                    href={getOnboardingWhatsAppHref()}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex h-9 items-center justify-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-600 px-3 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-emerald-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
                  >
                    <WhatsAppIcon />
                    <span>Enviar por WhatsApp</span>
                  </a>
                </div>

                <div className="flex items-center justify-between border-t border-[#C3E7EC] pt-3">
                  <button
                    type="button"
                    onClick={() => {
                      setGeneratedLink(null);
                      setLinkCopied(false);
                      setLinkError(null);
                    }}
                    className="text-xs font-semibold text-[#1E7A84] hover:text-[#263547]"
                  >
                    Gerar outro link
                  </button>
                  <button
                    type="button"
                    onClick={closeLinkModal}
                    className="inline-flex h-9 items-center rounded-lg border border-[#C3E7EC] bg-white px-3.5 text-sm font-semibold text-[#263547] hover:bg-[#E6F6F8]"
                  >
                    Concluir
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
