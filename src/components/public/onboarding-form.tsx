"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ClinicaChangLogo } from "@/components/brand/clinica-chang-logo";
import type { BiologicalSex, RaceColor } from "@/db/schema/enums";
import { isValidCpf, stripNonDigits } from "@/lib/validators/br";

const BRAZILIAN_UFS = [
  "AC",
  "AL",
  "AP",
  "AM",
  "BA",
  "CE",
  "DF",
  "ES",
  "GO",
  "MA",
  "MT",
  "MS",
  "MG",
  "PA",
  "PB",
  "PR",
  "PE",
  "PI",
  "RJ",
  "RN",
  "RS",
  "RO",
  "RR",
  "SC",
  "SP",
  "SE",
  "TO",
] as const;

type BrazilianUf = (typeof BRAZILIAN_UFS)[number];

function isMinorBirthDate(birthDate: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(birthDate);
  if (match === null) {
    return false;
  }
  const birthYear = Number(match[1]);
  const birthMonth = Number(match[2]);
  const birthDay = Number(match[3]);

  const todayFormatted = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bahia",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
  const todayMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(todayFormatted);
  if (todayMatch === null) {
    return false;
  }

  const todayYear = Number(todayMatch[1]);
  const todayMonth = Number(todayMatch[2]);
  const todayDay = Number(todayMatch[3]);

  let age = todayYear - birthYear;
  if (todayMonth < birthMonth || (todayMonth === birthMonth && todayDay < birthDay)) {
    age -= 1;
  }
  return age >= 0 && age < 18;
}

interface OnboardingFormProps {
  readonly token: string;
  /** The clinic that issued the link (or the platform name when the token finds none). */
  readonly brandName: string;
}

interface ValidatedTokenData {
  readonly valid: true;
  readonly clinicName: string;
  readonly expectedName: string | null;
  readonly expiresAt: string;
}

interface ApiValidationDetail {
  readonly path: string;
  readonly message: string;
}

interface ApiErrorPayload {
  readonly error?: {
    readonly code?: string;
    readonly message?: string;
    readonly details?: readonly ApiValidationDetail[];
  };
}

interface ViaCepResponse {
  readonly cep: string;
  readonly street: string;
  readonly neighborhood: string;
  readonly city: string;
  readonly uf: string;
  readonly ibgeCode: string;
}

type PageStatus = "validating" | "ready" | "invalid" | "submitted";

const BIOLOGICAL_SEX_OPTIONS: ReadonlyArray<{
  readonly value: BiologicalSex;
  readonly label: string;
}> = [
  { value: "FEMALE", label: "Feminino" },
  { value: "MALE", label: "Masculino" },
  { value: "INTERSEX", label: "Intersexo" },
  { value: "UNKNOWN", label: "Não informado" },
];

const RACE_COLOR_OPTIONS: ReadonlyArray<{
  readonly value: RaceColor;
  readonly label: string;
}> = [
  { value: "BRANCA", label: "Branca" },
  { value: "PRETA", label: "Preta" },
  { value: "PARDA", label: "Parda" },
  { value: "AMARELA", label: "Amarela" },
  { value: "INDIGENA", label: "Indígena" },
  { value: "UNINFORMED", label: "Prefiro não informar" },
];

function formatCpfInput(raw: string): string {
  const digits = stripNonDigits(raw).slice(0, 11);
  if (digits.length <= 3) return digits;
  if (digits.length <= 6) return `${digits.slice(0, 3)}.${digits.slice(3)}`;
  if (digits.length <= 9) {
    return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6)}`;
  }
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
}

function formatPhoneInput(raw: string): string {
  const digits = stripNonDigits(raw).slice(0, 11);
  if (digits.length <= 2) return digits;
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  if (digits.length <= 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7)}`;
}

function formatCepInput(raw: string): string {
  const digits = stripNonDigits(raw).slice(0, 8);
  if (digits.length <= 5) return digits;
  return `${digits.slice(0, 5)}-${digits.slice(5)}`;
}

function formatExpiryBahia(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return "";
  }
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Bahia",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function isBrazilianUf(value: string): value is BrazilianUf {
  return (BRAZILIAN_UFS as readonly string[]).includes(value);
}

const inputBaseClass =
  "w-full rounded-xl border border-[#c3e7ec] bg-white px-3.5 py-2.5 text-sm text-[#263547] placeholder:text-[#607b8c] transition-colors focus:border-[#1e7a84] focus:outline-none focus:ring-2 focus:ring-[#1e7a84]/20 disabled:cursor-not-allowed disabled:bg-[#f4fafb] disabled:text-[#607b8c]";

const labelBaseClass = "mb-1.5 block text-sm font-semibold text-[#263547]";

const ONBOARDING_FIELD_ORDER: readonly string[] = [
  "fullName",
  "cpf",
  "birthDate",
  "biologicalSex",
  "motherName",
  "guardianName",
  "guardianRelationship",
  "guardianCpf",
  "phone",
  "email",
  "addressCep",
  "emergencyContactPhone",
  "lgpdConsent",
];

function focusFirstInvalidField(errors: Readonly<Record<string, string>>): void {
  const firstOrdered = ONBOARDING_FIELD_ORDER.find((field) => field in errors);
  const firstKey = firstOrdered ?? Object.keys(errors)[0];
  if (firstKey === undefined) {
    return;
  }
  const element = document.getElementById(firstKey);
  if (element instanceof HTMLElement) {
    element.focus();
  }
}

export function OnboardingForm({ token, brandName }: OnboardingFormProps) {
  const [pageStatus, setPageStatus] = useState<PageStatus>("validating");
  const [tokenData, setTokenData] = useState<ValidatedTokenData | null>(null);
  const clinicName = tokenData?.clinicName ?? brandName;
  const [invalidMessage, setInvalidMessage] = useState<string>(
    "Este link de pré-cadastro já foi utilizado ou expirou.",
  );

  // Patient identification
  const [fullName, setFullName] = useState("");
  const [socialName, setSocialName] = useState("");
  const [cpf, setCpf] = useState("");
  const [birthDate, setBirthDate] = useState("");
  const [biologicalSex, setBiologicalSex] = useState<BiologicalSex | "">("");
  const [raceColor, setRaceColor] = useState<RaceColor>("UNINFORMED");
  const [motherName, setMotherName] = useState("");
  const [motherNameUnknown, setMotherNameUnknown] = useState(false);

  // Contact
  const [phone, setPhone] = useState("");
  const [phoneIsWhatsapp, setPhoneIsWhatsapp] = useState(true);
  const [email, setEmail] = useState("");

  // Address
  const [addressCep, setAddressCep] = useState("");
  const [addressStreet, setAddressStreet] = useState("");
  const [addressNumber, setAddressNumber] = useState("");
  const [addressComplement, setAddressComplement] = useState("");
  const [addressNeighborhood, setAddressNeighborhood] = useState("");
  const [addressCity, setAddressCity] = useState("");
  const [addressUf, setAddressUf] = useState<BrazilianUf>("BA");
  const [addressIbgeCode, setAddressIbgeCode] = useState<string | null>(null);
  const [cepLookupState, setCepLookupState] = useState<"idle" | "loading" | "found" | "error">(
    "idle",
  );
  const [cepLookupMessage, setCepLookupMessage] = useState<string | null>(null);

  // Emergency & allergies
  const [emergencyContactName, setEmergencyContactName] = useState("");
  const [emergencyContactPhone, setEmergencyContactPhone] = useState("");
  const [reportedAllergies, setReportedAllergies] = useState("");

  // Legal guardian (shown automatically when patient is < 18)
  const [guardianName, setGuardianName] = useState("");
  const [guardianRelationship, setGuardianRelationship] = useState("");
  const [guardianCpf, setGuardianCpf] = useState("");

  // Consent & submission state
  const [lgpdConsent, setLgpdConsent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [submissionNote, setSubmissionNote] = useState<string | null>(null);

  const lastLookedUpCepRef = useRef<string>("");

  const isMinor = useMemo(() => {
    if (birthDate.length !== 10) {
      return false;
    }
    return isMinorBirthDate(birthDate);
  }, [birthDate]);

  useEffect(() => {
    const controller = new AbortController();

    async function validateToken(): Promise<void> {
      try {
        const response = await fetch(`/api/public/cadastro/${encodeURIComponent(token)}`, {
          method: "GET",
          cache: "no-store",
          signal: controller.signal,
        });

        const payload: unknown = await response.json().catch(() => null);

        if (!response.ok) {
          const errorPayload = payload as ApiErrorPayload | null;
          setInvalidMessage(
            errorPayload?.error?.message ??
              "Este link de pré-cadastro já foi utilizado ou expirou.",
          );
          setPageStatus("invalid");
          return;
        }

        const dataWrapper = payload as { readonly data?: ValidatedTokenData } | null;
        if (dataWrapper?.data === undefined) {
          setInvalidMessage("Não foi possível validar este link de pré-cadastro.");
          setPageStatus("invalid");
          return;
        }

        setTokenData(dataWrapper.data);
        if (
          dataWrapper.data.expectedName !== null &&
          dataWrapper.data.expectedName.trim().length > 0
        ) {
          setFullName((current) =>
            current.trim().length === 0 ? dataWrapper.data?.expectedName ?? "" : current,
          );
        }
        setPageStatus("ready");
      } catch (error: unknown) {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
        setInvalidMessage(
          "Não foi possível conectar ao servidor. Verifique sua internet e tente novamente.",
        );
        setPageStatus("invalid");
      }
    }

    void validateToken();

    return () => {
      controller.abort();
    };
  }, [token]);

  const lookupCep = useCallback(async (digits: string, signal: AbortSignal): Promise<void> => {
    setCepLookupState("loading");
    setCepLookupMessage(null);

    try {
      const response = await fetch(`/api/public/cep/${encodeURIComponent(digits)}`, {
        method: "GET",
        cache: "no-store",
        signal,
      });

      const payload: unknown = await response.json().catch(() => null);

      if (!response.ok) {
        const errPayload = payload as ApiErrorPayload | null;
        setCepLookupState("error");
        setCepLookupMessage(
          errPayload?.error?.message ?? "CEP não encontrado. Você pode preencher o endereço manualmente.",
        );
        return;
      }

      const cepData = payload as ViaCepResponse | null;
      if (cepData === null) {
        setCepLookupState("error");
        setCepLookupMessage("Não foi possível consultar o CEP. Preencha o endereço manualmente.");
        return;
      }

      if (cepData.street.trim().length > 0) {
        setAddressStreet(cepData.street);
      }
      if (cepData.neighborhood.trim().length > 0) {
        setAddressNeighborhood(cepData.neighborhood);
      }
      if (cepData.city.trim().length > 0) {
        setAddressCity(cepData.city);
      }
      const normalizedUf = cepData.uf.trim().toUpperCase();
      if (isBrazilianUf(normalizedUf)) {
        setAddressUf(normalizedUf);
      }
      const ibgeDigits = stripNonDigits(cepData.ibgeCode);
      setAddressIbgeCode(ibgeDigits.length === 7 ? ibgeDigits : null);
      setCepLookupState("found");
      setCepLookupMessage("Endereço preenchido automaticamente.");
    } catch (error: unknown) {
      if (error instanceof DOMException && error.name === "AbortError") {
        return;
      }
      setCepLookupState("error");
      setCepLookupMessage(
        "Consulta de CEP indisponível no momento. Preencha o endereço manualmente.",
      );
    }
  }, []);

  useEffect(() => {
    const digits = stripNonDigits(addressCep);
    if (digits.length !== 8) {
      if (digits.length < 8) {
        lastLookedUpCepRef.current = "";
        setCepLookupState("idle");
        setCepLookupMessage(null);
      }
      return;
    }

    if (lastLookedUpCepRef.current === digits) {
      return;
    }

    lastLookedUpCepRef.current = digits;
    const controller = new AbortController();
    void lookupCep(digits, controller.signal);

    return () => {
      controller.abort();
    };
  }, [addressCep, lookupCep]);

  const clearFieldError = useCallback((field: string) => {
    setFieldErrors((prev) => {
      if (!(field in prev)) {
        return prev;
      }
      const next = { ...prev };
      delete next[field];
      return next;
    });
  }, []);

  const handleSubmit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setFormError(null);

    const clientErrors: Record<string, string> = {};

    if (fullName.trim().length < 2) {
      clientErrors.fullName = "Informe seu nome completo.";
    }

    const cpfDigits = stripNonDigits(cpf);
    if (cpfDigits.length > 0 && !isValidCpf(cpfDigits)) {
      clientErrors.cpf = "CPF inválido. Confira os 11 dígitos.";
    }

    if (birthDate.trim().length === 0) {
      clientErrors.birthDate = "Informe a data de nascimento.";
    }

    if (biologicalSex === "") {
      clientErrors.biologicalSex = "Selecione o sexo biológico.";
    }

    if (!motherNameUnknown && motherName.trim().length < 2) {
      clientErrors.motherName = "Informe o nome da mãe ou marque \"Não consta\".";
    }

    const phoneDigits = stripNonDigits(phone);
    if (phoneDigits.length < 10 || phoneDigits.length > 13) {
      clientErrors.phone = "Informe um telefone válido com DDD.";
    }

    const emergencyPhoneDigits = stripNonDigits(emergencyContactPhone);
    if (
      emergencyPhoneDigits.length > 0 &&
      (emergencyPhoneDigits.length < 10 || emergencyPhoneDigits.length > 13)
    ) {
      clientErrors.emergencyContactPhone = "Informe um telefone de emergência válido com DDD.";
    }

    const cepDigits = stripNonDigits(addressCep);
    if (cepDigits.length > 0 && cepDigits.length !== 8) {
      clientErrors.addressCep = "CEP inválido. Informe 8 dígitos.";
    }

    if (isMinor) {
      if (guardianName.trim().length < 2) {
        clientErrors.guardianName = "Informe o nome completo do responsável legal.";
      }
      if (guardianRelationship.trim().length < 2) {
        clientErrors.guardianRelationship = "Informe o vínculo do responsável legal.";
      }
      const guardianCpfDigits = stripNonDigits(guardianCpf);
      if (guardianCpfDigits.length > 0 && !isValidCpf(guardianCpfDigits)) {
        clientErrors.guardianCpf = "CPF do responsável inválido.";
      }
    }

    if (!lgpdConsent) {
      clientErrors.lgpdConsent =
        "É obrigatório aceitar o termo de consentimento LGPD para enviar o pré-cadastro.";
    }

    if (Object.keys(clientErrors).length > 0) {
      setFieldErrors(clientErrors);
      setFormError("Revise os campos destacados antes de enviar.");
      focusFirstInvalidField(clientErrors);
      return;
    }

    setFieldErrors({});
    setSubmitting(true);

    try {
      const payload = {
        fullName: fullName.trim(),
        socialName: socialName.trim().length > 0 ? socialName.trim() : null,
        cpf: cpfDigits.length > 0 ? cpfDigits : null,
        birthDate,
        biologicalSex,
        raceColor,
        motherName: motherNameUnknown ? null : motherName.trim(),
        motherNameUnknown,
        phone: phoneDigits,
        phoneIsWhatsapp,
        email: email.trim().length > 0 ? email.trim() : null,
        addressCep: cepDigits.length === 8 ? cepDigits : null,
        addressStreet: addressStreet.trim().length > 0 ? addressStreet.trim() : null,
        addressNumber: addressNumber.trim().length > 0 ? addressNumber.trim() : null,
        addressComplement: addressComplement.trim().length > 0 ? addressComplement.trim() : null,
        addressNeighborhood:
          addressNeighborhood.trim().length > 0 ? addressNeighborhood.trim() : null,
        addressCity: addressCity.trim().length > 0 ? addressCity.trim() : null,
        addressIbgeCode: addressIbgeCode ?? null,
        addressUf,
        emergencyContactName:
          emergencyContactName.trim().length > 0 ? emergencyContactName.trim() : null,
        emergencyContactPhone: emergencyPhoneDigits.length > 0 ? emergencyPhoneDigits : null,
        guardianName: isMinor && guardianName.trim().length > 0 ? guardianName.trim() : null,
        guardianRelationship:
          isMinor && guardianRelationship.trim().length > 0 ? guardianRelationship.trim() : null,
        guardianCpf:
          isMinor && stripNonDigits(guardianCpf).length > 0 ? stripNonDigits(guardianCpf) : null,
        reportedAllergies: reportedAllergies.trim().length > 0 ? reportedAllergies.trim() : null,
        lgpdConsent: true as const,
      };

      const response = await fetch(`/api/public/cadastro/${encodeURIComponent(token)}`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(payload),
      });

      const responsePayload: unknown = await response.json().catch(() => null);

      if (!response.ok) {
        const errPayload = responsePayload as ApiErrorPayload | null;
        if (response.status === 404 || response.status === 410) {
          setInvalidMessage(
            errPayload?.error?.message ??
              "Este link de pré-cadastro já foi utilizado ou expirou.",
          );
          setPageStatus("invalid");
          return;
        }

        if (errPayload?.error?.details !== undefined && errPayload.error.details.length > 0) {
          const mappedErrors: Record<string, string> = {};
          for (const detail of errPayload.error.details) {
            if (detail.path.length > 0 && !(detail.path in mappedErrors)) {
              mappedErrors[detail.path] = detail.message;
            }
          }
          setFieldErrors(mappedErrors);
          focusFirstInvalidField(mappedErrors);
        }

        setFormError(
          errPayload?.error?.message ??
            "Não foi possível enviar o pré-cadastro. Verifique os dados informados.",
        );
        return;
      }

      const successWrapper = responsePayload as {
        readonly data?: { readonly status?: string; readonly message?: string };
      } | null;

      if (successWrapper?.data?.status === "EXISTING_PATIENT") {
        setSubmissionNote(
          "Seus dados já constavam em nossa base e foram vinculados com segurança para confirmação na recepção.",
        );
      } else {
        setSubmissionNote(null);
      }

      setPageStatus("submitted");
    } catch {
      setFormError(
        "Erro de conexão ao enviar o pré-cadastro. Verifique sua internet e tente novamente.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="min-h-screen bg-[#f4fafb] px-4 py-6 text-[#263547] sm:py-10">
      <div className="mx-auto max-w-lg">
        <header className="mb-6 flex flex-col items-center text-center">
          <ClinicaChangLogo variant="full" aquaAccent name={clinicName} />
        </header>

        {pageStatus === "validating" && (
          <section
            aria-busy="true"
            className="rounded-2xl border border-[#c3e7ec] bg-white p-6 shadow-[0_8px_28px_rgba(38,53,71,0.06)] sm:p-8"
          >
            <div className="flex flex-col items-center gap-3 py-8 text-center">
              <span
                aria-hidden="true"
                className="h-9 w-9 animate-spin rounded-full border-[3px] border-[#e6f6f8] border-t-[#1e7a84]"
              />
              <p className="text-sm font-medium text-[#476072]">
                Validando seu link de pré-cadastro...
              </p>
            </div>
          </section>
        )}

        {pageStatus === "invalid" && (
          <section className="rounded-2xl border border-[#c3e7ec] bg-white p-6 shadow-[0_8px_28px_rgba(38,53,71,0.06)] sm:p-8">
            <div className="flex flex-col items-center text-center">
              <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-[#e6f6f8] text-[#1e7a84]">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  className="h-6 w-6"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="12" r="10" />
                  <line x1="12" y1="8" x2="12" y2="12" />
                  <line x1="12" y1="16" x2="12.01" y2="16" />
                </svg>
              </div>
              <h1 className="text-xl font-bold tracking-[-0.02em] text-[#263547]">
                Link indisponível
              </h1>
              <p className="mt-2 max-w-sm text-sm leading-relaxed text-[#476072]">
                {invalidMessage}
              </p>
              <p className="mt-4 rounded-xl bg-[#f4fafb] px-4 py-3 text-xs leading-relaxed text-[#355163]">
                Caso precise de um novo link, entre em contato com a recepção da clínica ou
                realize o cadastro diretamente ao chegar.
              </p>
            </div>
          </section>
        )}

        {pageStatus === "submitted" && (
          <section className="rounded-2xl border border-[#c3e7ec] bg-white p-6 shadow-[0_8px_28px_rgba(38,53,71,0.06)] sm:p-8">
            <div className="flex flex-col items-center text-center">
              <div className="mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-[#e6f6f8] text-[#1e7a84]">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  className="h-7 w-7"
                  stroke="currentColor"
                  strokeWidth={2.2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <polyline points="20 6 9 17 4 12" />
                </svg>
              </div>
              <h1 className="text-2xl font-bold tracking-[-0.02em] text-[#263547]">
                Pré-cadastro enviado!
              </h1>
              <p className="mt-2.5 max-w-sm text-base leading-relaxed text-[#355163]">
                Pré-cadastro enviado! Basta informar seu nome na recepção ao chegar.
              </p>
              {submissionNote !== null && (
                <p className="mt-4 rounded-xl bg-[#f4fafb] px-4 py-3 text-xs leading-relaxed text-[#476072]">
                  {submissionNote}
                </p>
              )}
              <div className="mt-6 w-full border-t border-[#e6f6f8] pt-4 text-xs text-[#476072]">
                {clinicName} — Você já pode fechar esta página.
              </div>
            </div>
          </section>
        )}

        {pageStatus === "ready" && (
          <section className="rounded-2xl border border-[#c3e7ec] bg-white p-5 shadow-[0_8px_28px_rgba(38,53,71,0.06)] sm:p-7">
            <div className="mb-6 border-b border-[#e6f6f8] pb-5">
              <h1 className="text-2xl font-bold tracking-[-0.025em] text-[#263547]">
                Pré-cadastro do paciente
              </h1>
              <p className="mt-1.5 text-sm leading-relaxed text-[#476072]">
                Preencha seus dados antes da consulta para agilizar seu atendimento na recepção da{" "}
                <strong className="font-semibold text-[#263547]">{clinicName}</strong>
                .
              </p>
              {tokenData?.expiresAt !== undefined && (
                <p className="mt-2 text-xs text-[#1e7a84] tabular-nums">
                  Link válido até {formatExpiryBahia(tokenData.expiresAt)} (horário de Salvador)
                </p>
              )}
            </div>

            {formError !== null && (
              <div
                role="alert"
                className="mb-5 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-3 text-sm text-rose-900"
              >
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  className="mt-0.5 h-4 w-4 shrink-0 text-rose-700"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <circle cx="12" cy="12" r="10" />
                  <line x1="12" y1="8" x2="12" y2="12" />
                  <line x1="12" y1="16" x2="12.01" y2="16" />
                </svg>
                <span>{formError}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} noValidate className="space-y-6">
              {/* Dados pessoais */}
              <fieldset className="space-y-4">
                <legend className="text-base font-bold text-[#263547]">Dados pessoais</legend>

                <div>
                  <label htmlFor="fullName" className={labelBaseClass}>
                    Nome completo <span className="text-[#1e7a84]">*</span>
                  </label>
                  <input
                    id="fullName"
                    name="fullName"
                    type="text"
                    required
                    autoComplete="name"
                    aria-invalid={Boolean(fieldErrors.fullName)}
                    aria-describedby={
                      fieldErrors.fullName !== undefined ? "fullName-error" : undefined
                    }
                    value={fullName}
                    onChange={(e) => {
                      setFullName(e.target.value);
                      clearFieldError("fullName");
                    }}
                    placeholder="Como consta no documento"
                    className={inputBaseClass}
                  />
                  {fieldErrors.fullName !== undefined && (
                    <p id="fullName-error" className="mt-1 text-xs font-medium text-rose-700">
                      {fieldErrors.fullName}
                    </p>
                  )}
                </div>

                <div>
                  <label htmlFor="socialName" className={labelBaseClass}>
                    Nome social (opcional)
                  </label>
                  <input
                    id="socialName"
                    name="socialName"
                    type="text"
                    value={socialName}
                    onChange={(e) => {
                      setSocialName(e.target.value);
                      clearFieldError("socialName");
                    }}
                    placeholder="Como prefere ser chamado(a)"
                    className={inputBaseClass}
                  />
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="cpf" className={labelBaseClass}>
                      CPF
                    </label>
                    <input
                      id="cpf"
                      name="cpf"
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      enterKeyHint="next"
                      maxLength={14}
                      aria-invalid={Boolean(fieldErrors.cpf)}
                      aria-describedby={fieldErrors.cpf !== undefined ? "cpf-error" : undefined}
                      value={cpf}
                      onChange={(e) => {
                        setCpf(formatCpfInput(e.target.value));
                        clearFieldError("cpf");
                      }}
                      placeholder="000.000.000-00"
                      className={`${inputBaseClass} tabular-nums`}
                    />
                    {fieldErrors.cpf !== undefined && (
                      <p id="cpf-error" className="mt-1 text-xs font-medium text-rose-700">
                        {fieldErrors.cpf}
                      </p>
                    )}
                  </div>

                  <div>
                    <label htmlFor="birthDate" className={labelBaseClass}>
                      Data de nascimento <span className="text-[#1e7a84]">*</span>
                    </label>
                    <input
                      id="birthDate"
                      name="birthDate"
                      type="date"
                      required
                      autoComplete="bday"
                      aria-invalid={Boolean(fieldErrors.birthDate)}
                      aria-describedby={
                        fieldErrors.birthDate !== undefined ? "birthDate-error" : undefined
                      }
                      value={birthDate}
                      onChange={(e) => {
                        setBirthDate(e.target.value);
                        clearFieldError("birthDate");
                      }}
                      className={`${inputBaseClass} tabular-nums`}
                    />
                    {fieldErrors.birthDate !== undefined && (
                      <p id="birthDate-error" className="mt-1 text-xs font-medium text-rose-700">
                        {fieldErrors.birthDate}
                      </p>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="biologicalSex" className={labelBaseClass}>
                      Sexo biológico <span className="text-[#1e7a84]">*</span>
                    </label>
                    <select
                      id="biologicalSex"
                      name="biologicalSex"
                      required
                      aria-invalid={Boolean(fieldErrors.biologicalSex)}
                      aria-describedby={
                        fieldErrors.biologicalSex !== undefined
                          ? "biologicalSex-error"
                          : undefined
                      }
                      value={biologicalSex}
                      onChange={(e) => {
                        setBiologicalSex(e.target.value as BiologicalSex | "");
                        clearFieldError("biologicalSex");
                      }}
                      className={inputBaseClass}
                    >
                      <option value="">Selecione...</option>
                      {BIOLOGICAL_SEX_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                    {fieldErrors.biologicalSex !== undefined && (
                      <p
                        id="biologicalSex-error"
                        className="mt-1 text-xs font-medium text-rose-700"
                      >
                        {fieldErrors.biologicalSex}
                      </p>
                    )}
                  </div>

                  <div>
                    <label htmlFor="raceColor" className={labelBaseClass}>
                      Raça/Cor
                    </label>
                    <select
                      id="raceColor"
                      name="raceColor"
                      value={raceColor}
                      onChange={(e) => {
                        setRaceColor(e.target.value as RaceColor);
                        clearFieldError("raceColor");
                      }}
                      className={inputBaseClass}
                    >
                      {RACE_COLOR_OPTIONS.map((opt) => (
                        <option key={opt.value} value={opt.value}>
                          {opt.label}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <label htmlFor="motherName" className="text-sm font-semibold text-[#263547]">
                      Nome da mãe {!motherNameUnknown && <span className="text-[#1e7a84]">*</span>}
                    </label>
                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-[#355163] select-none">
                      <input
                        type="checkbox"
                        checked={motherNameUnknown}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setMotherNameUnknown(checked);
                          if (checked) {
                            setMotherName("");
                          }
                          clearFieldError("motherName");
                        }}
                        className="h-4 w-4 rounded border-[#c3e7ec] text-[#1e7a84] focus:ring-[#1e7a84]"
                      />
                      <span>Não consta</span>
                    </label>
                  </div>
                  <input
                    id="motherName"
                    name="motherName"
                    type="text"
                    disabled={motherNameUnknown}
                    required={!motherNameUnknown}
                    aria-invalid={Boolean(fieldErrors.motherName)}
                    aria-describedby={
                      fieldErrors.motherName !== undefined ? "motherName-error" : undefined
                    }
                    value={motherName}
                    onChange={(e) => {
                      setMotherName(e.target.value);
                      clearFieldError("motherName");
                    }}
                    placeholder={motherNameUnknown ? "Não consta no documento" : "Nome completo da mãe"}
                    className={inputBaseClass}
                  />
                  {fieldErrors.motherName !== undefined && (
                    <p id="motherName-error" className="mt-1 text-xs font-medium text-rose-700">
                      {fieldErrors.motherName}
                    </p>
                  )}
                </div>
              </fieldset>

              {/* Responsável legal (automático para menores de 18 anos) */}
              {isMinor && (
                <fieldset className="space-y-4 rounded-xl border border-[#9ed8df] bg-[#e6f6f8]/60 p-4">
                  <legend className="px-1 text-sm font-bold text-[#263547]">
                    Responsável legal (obrigatório para menores de 18 anos)
                  </legend>

                  <div>
                    <label htmlFor="guardianName" className={labelBaseClass}>
                      Nome do responsável legal <span className="text-[#1e7a84]">*</span>
                    </label>
                    <input
                      id="guardianName"
                      name="guardianName"
                      type="text"
                      required
                      aria-invalid={Boolean(fieldErrors.guardianName)}
                      aria-describedby={
                        fieldErrors.guardianName !== undefined ? "guardianName-error" : undefined
                      }
                      value={guardianName}
                      onChange={(e) => {
                        setGuardianName(e.target.value);
                        clearFieldError("guardianName");
                      }}
                      placeholder="Nome completo do responsável"
                      className={inputBaseClass}
                    />
                    {fieldErrors.guardianName !== undefined && (
                      <p
                        id="guardianName-error"
                        className="mt-1 text-xs font-medium text-rose-700"
                      >
                        {fieldErrors.guardianName}
                      </p>
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor="guardianRelationship" className={labelBaseClass}>
                        Vínculo / parentesco <span className="text-[#1e7a84]">*</span>
                      </label>
                      <input
                        id="guardianRelationship"
                        name="guardianRelationship"
                        type="text"
                        required
                        aria-invalid={Boolean(fieldErrors.guardianRelationship)}
                        aria-describedby={
                          fieldErrors.guardianRelationship !== undefined
                            ? "guardianRelationship-error"
                            : undefined
                        }
                        value={guardianRelationship}
                        onChange={(e) => {
                          setGuardianRelationship(e.target.value);
                          clearFieldError("guardianRelationship");
                        }}
                        placeholder="Ex.: Mãe, Pai, Tutor"
                        className={inputBaseClass}
                      />
                      {fieldErrors.guardianRelationship !== undefined && (
                        <p
                          id="guardianRelationship-error"
                          className="mt-1 text-xs font-medium text-rose-700"
                        >
                          {fieldErrors.guardianRelationship}
                        </p>
                      )}
                    </div>

                    <div>
                      <label htmlFor="guardianCpf" className={labelBaseClass}>
                        CPF do responsável (opcional)
                      </label>
                      <input
                        id="guardianCpf"
                        name="guardianCpf"
                        type="text"
                        inputMode="numeric"
                        maxLength={14}
                        aria-invalid={Boolean(fieldErrors.guardianCpf)}
                        aria-describedby={
                          fieldErrors.guardianCpf !== undefined ? "guardianCpf-error" : undefined
                        }
                        value={guardianCpf}
                        onChange={(e) => {
                          setGuardianCpf(formatCpfInput(e.target.value));
                          clearFieldError("guardianCpf");
                        }}
                        placeholder="000.000.000-00"
                        className={`${inputBaseClass} tabular-nums`}
                      />
                      {fieldErrors.guardianCpf !== undefined && (
                        <p
                          id="guardianCpf-error"
                          className="mt-1 text-xs font-medium text-rose-700"
                        >
                          {fieldErrors.guardianCpf}
                        </p>
                      )}
                    </div>
                  </div>
                </fieldset>
              )}

              {/* Contato */}
              <fieldset className="space-y-4 border-t border-[#e6f6f8] pt-5">
                <legend className="text-base font-bold text-[#263547]">Contato</legend>

                <div>
                  <label htmlFor="phone" className={labelBaseClass}>
                    Telefone / WhatsApp <span className="text-[#1e7a84]">*</span>
                  </label>
                  <input
                    id="phone"
                    name="phone"
                    type="tel"
                    inputMode="tel"
                    required
                    autoComplete="tel-national"
                    maxLength={15}
                    aria-invalid={Boolean(fieldErrors.phone)}
                    aria-describedby={fieldErrors.phone !== undefined ? "phone-error" : undefined}
                    value={phone}
                    onChange={(e) => {
                      setPhone(formatPhoneInput(e.target.value));
                      clearFieldError("phone");
                    }}
                    placeholder="(71) 99999-9999"
                    className={`${inputBaseClass} tabular-nums`}
                  />
                  {fieldErrors.phone !== undefined && (
                    <p id="phone-error" className="mt-1 text-xs font-medium text-rose-700">
                      {fieldErrors.phone}
                    </p>
                  )}

                  <label className="mt-2 inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-[#355163] select-none">
                    <input
                      type="checkbox"
                      checked={phoneIsWhatsapp}
                      onChange={(e) => setPhoneIsWhatsapp(e.target.checked)}
                      className="h-4 w-4 rounded border-[#c3e7ec] text-[#1e7a84] focus:ring-[#1e7a84]"
                    />
                    <span>Este número também recebe mensagens por WhatsApp</span>
                  </label>
                </div>

                <div>
                  <label htmlFor="email" className={labelBaseClass}>
                    E-mail (opcional)
                  </label>
                  <input
                    id="email"
                    name="email"
                    type="email"
                    autoComplete="email"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    aria-invalid={Boolean(fieldErrors.email)}
                    aria-describedby={fieldErrors.email !== undefined ? "email-error" : undefined}
                    value={email}
                    onChange={(e) => {
                      setEmail(e.target.value);
                      clearFieldError("email");
                    }}
                    placeholder="voce@exemplo.com.br"
                    className={inputBaseClass}
                  />
                  {fieldErrors.email !== undefined && (
                    <p id="email-error" className="mt-1 text-xs font-medium text-rose-700">
                      {fieldErrors.email}
                    </p>
                  )}
                </div>
              </fieldset>

              {/* Endereço */}
              <fieldset className="space-y-4 border-t border-[#e6f6f8] pt-5">
                <legend className="text-base font-bold text-[#263547]">Endereço</legend>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="addressCep" className={labelBaseClass}>
                      CEP
                    </label>
                    <div className="relative">
                      <input
                        id="addressCep"
                        name="addressCep"
                        type="text"
                        inputMode="numeric"
                        autoComplete="postal-code"
                        maxLength={9}
                        aria-invalid={Boolean(fieldErrors.addressCep)}
                        aria-describedby={
                          fieldErrors.addressCep !== undefined
                            ? "addressCep-error"
                            : cepLookupMessage !== null
                              ? "addressCep-status"
                              : undefined
                        }
                        value={addressCep}
                        onChange={(e) => {
                          setAddressCep(formatCepInput(e.target.value));
                          clearFieldError("addressCep");
                        }}
                        placeholder="40000-000"
                        className={`${inputBaseClass} pr-9 tabular-nums`}
                      />
                      {cepLookupState === "loading" && (
                        <span
                          aria-label="Buscando CEP"
                          className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin rounded-full border-2 border-[#e6f6f8] border-t-[#1e7a84]"
                        />
                      )}
                    </div>
                    {fieldErrors.addressCep !== undefined && (
                      <p
                        id="addressCep-error"
                        className="mt-1 text-xs font-medium text-rose-700"
                      >
                        {fieldErrors.addressCep}
                      </p>
                    )}
                    {cepLookupMessage !== null && fieldErrors.addressCep === undefined && (
                      <p
                        id="addressCep-status"
                        role="status"
                        aria-live="polite"
                        className={`mt-1 text-xs ${
                          cepLookupState === "found" ? "text-[#1e7a84]" : "text-[#476072]"
                        }`}
                      >
                        {cepLookupMessage}
                      </p>
                    )}
                  </div>

                  <div>
                    <label htmlFor="addressNumber" className={labelBaseClass}>
                      Número
                    </label>
                    <input
                      id="addressNumber"
                      name="addressNumber"
                      type="text"
                      value={addressNumber}
                      onChange={(e) => {
                        setAddressNumber(e.target.value);
                        clearFieldError("addressNumber");
                      }}
                      placeholder="Ex.: 120 ou S/N"
                      className={inputBaseClass}
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="addressStreet" className={labelBaseClass}>
                    Rua
                  </label>
                  <input
                    id="addressStreet"
                    name="addressStreet"
                    type="text"
                    autoComplete="street-address"
                    value={addressStreet}
                    onChange={(e) => {
                      setAddressStreet(e.target.value);
                      clearFieldError("addressStreet");
                    }}
                    placeholder="Nome da rua ou avenida"
                    className={inputBaseClass}
                  />
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="addressNeighborhood" className={labelBaseClass}>
                      Bairro
                    </label>
                    <input
                      id="addressNeighborhood"
                      name="addressNeighborhood"
                      type="text"
                      value={addressNeighborhood}
                      onChange={(e) => {
                        setAddressNeighborhood(e.target.value);
                        clearFieldError("addressNeighborhood");
                      }}
                      placeholder="Bairro"
                      className={inputBaseClass}
                    />
                  </div>

                  <div>
                    <label htmlFor="addressComplement" className={labelBaseClass}>
                      Complemento (opcional)
                    </label>
                    <input
                      id="addressComplement"
                      name="addressComplement"
                      type="text"
                      value={addressComplement}
                      onChange={(e) => setAddressComplement(e.target.value)}
                      placeholder="Apto, bloco, referência"
                      className={inputBaseClass}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div className="sm:col-span-2">
                    <label htmlFor="addressCity" className={labelBaseClass}>
                      Cidade
                    </label>
                    <input
                      id="addressCity"
                      name="addressCity"
                      type="text"
                      autoComplete="address-level2"
                      value={addressCity}
                      onChange={(e) => {
                        setAddressCity(e.target.value);
                        clearFieldError("addressCity");
                      }}
                      placeholder="Salvador"
                      className={inputBaseClass}
                    />
                  </div>

                  <div>
                    <label htmlFor="addressUf" className={labelBaseClass}>
                      UF
                    </label>
                    <select
                      id="addressUf"
                      name="addressUf"
                      autoComplete="address-level1"
                      value={addressUf}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (isBrazilianUf(val)) {
                          setAddressUf(val);
                        }
                      }}
                      className={inputBaseClass}
                    >
                      {BRAZILIAN_UFS.map((uf) => (
                        <option key={uf} value={uf}>
                          {uf}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </fieldset>

              {/* Contato de emergência e alergias */}
              <fieldset className="space-y-4 border-t border-[#e6f6f8] pt-5">
                <legend className="text-base font-bold text-[#263547]">
                  Informações adicionais
                </legend>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label htmlFor="emergencyContactName" className={labelBaseClass}>
                      Contato de emergência
                    </label>
                    <input
                      id="emergencyContactName"
                      name="emergencyContactName"
                      type="text"
                      value={emergencyContactName}
                      onChange={(e) => setEmergencyContactName(e.target.value)}
                      placeholder="Nome de um familiar ou amigo"
                      className={inputBaseClass}
                    />
                  </div>

                  <div>
                    <label htmlFor="emergencyContactPhone" className={labelBaseClass}>
                      Telefone de emergência
                    </label>
                    <input
                      id="emergencyContactPhone"
                      name="emergencyContactPhone"
                      type="tel"
                      inputMode="tel"
                      maxLength={15}
                      aria-invalid={Boolean(fieldErrors.emergencyContactPhone)}
                      aria-describedby={
                        fieldErrors.emergencyContactPhone !== undefined
                          ? "emergencyContactPhone-error"
                          : undefined
                      }
                      value={emergencyContactPhone}
                      onChange={(e) => {
                        setEmergencyContactPhone(formatPhoneInput(e.target.value));
                        clearFieldError("emergencyContactPhone");
                      }}
                      placeholder="(71) 99999-9999"
                      className={`${inputBaseClass} tabular-nums`}
                    />
                    {fieldErrors.emergencyContactPhone !== undefined && (
                      <p
                        id="emergencyContactPhone-error"
                        className="mt-1 text-xs font-medium text-rose-700"
                      >
                        {fieldErrors.emergencyContactPhone}
                      </p>
                    )}
                  </div>
                </div>

                <div>
                  <label htmlFor="reportedAllergies" className={labelBaseClass}>
                    Alergias conhecidas (opcional)
                  </label>
                  <textarea
                    id="reportedAllergies"
                    name="reportedAllergies"
                    rows={3}
                    maxLength={500}
                    value={reportedAllergies}
                    onChange={(e) => setReportedAllergies(e.target.value)}
                    placeholder="Informe medicamentos, alimentos ou substâncias que causam alergia (ex.: dipirona, penicilina, látex)."
                    className={inputBaseClass}
                  />
                </div>
              </fieldset>

              {/* Consentimento LGPD */}
              <div className="rounded-xl border border-[#c3e7ec] bg-[#f4fafb] p-4">
                <label className="flex cursor-pointer items-start gap-3 text-xs leading-relaxed text-[#263547] select-none">
                  <input
                    id="lgpdConsent"
                    name="lgpdConsent"
                    type="checkbox"
                    aria-invalid={Boolean(fieldErrors.lgpdConsent)}
                    aria-describedby={
                      fieldErrors.lgpdConsent !== undefined ? "lgpdConsent-error" : undefined
                    }
                    checked={lgpdConsent}
                    onChange={(e) => {
                      setLgpdConsent(e.target.checked);
                      clearFieldError("lgpdConsent");
                    }}
                    className="mt-0.5 h-4 w-4 shrink-0 rounded border-[#9ed8df] text-[#1e7a84] focus:ring-[#1e7a84]"
                  />
                  <span>
                    Autorizo o tratamento dos meus dados pessoais e de saúde pela{" "}
                    <strong className="font-semibold">{clinicName}</strong>{" "}
                    exclusivamente para fins de cadastro, agendamento e assistência clínica, em
                    conformidade com a Lei Geral de Proteção de Dados (LGPD — Lei nº 13.709/2018).{" "}
                    <span className="font-semibold text-[#1e7a84]">*</span>
                  </span>
                </label>
                {fieldErrors.lgpdConsent !== undefined && (
                  <p id="lgpdConsent-error" className="mt-2 text-xs font-medium text-rose-700">
                    {fieldErrors.lgpdConsent}
                  </p>
                )}
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#263547] px-5 py-3.5 text-sm font-semibold text-white shadow-[0_6px_18px_rgba(38,53,71,0.18)] transition-colors hover:bg-[#1b2735] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1e7a84] disabled:cursor-not-allowed disabled:opacity-65"
              >
                {submitting && (
                  <span
                    aria-hidden="true"
                    className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white"
                  />
                )}
                <span>{submitting ? "Enviando pré-cadastro..." : "Enviar pré-cadastro"}</span>
              </button>
            </form>
          </section>
        )}

        <footer className="mt-6 text-center text-xs text-[#476072]">
          Ambiente protegido · {clinicName}
        </footer>
      </div>
    </main>
  );
}
