"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { ClinicaChangLogo } from "@/components/brand/clinica-chang-logo";

interface DocumentDownloadClientProps {
  readonly token: string;
  /** The clinic that issued the link (or the platform name when the token finds none). */
  readonly brandName: string;
}

interface PublicDocumentMeta {
  readonly valid: true;
  readonly clinicName: string;
  readonly documentType: string;
  readonly title: string;
  readonly patientInitials: string;
  readonly expiresAt: string;
}

interface ApiErrorPayload {
  readonly error?: {
    readonly code?: string;
    readonly message?: string;
  };
}

type PageStatus = "loading" | "ready" | "unavailable";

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

function extractFilenameFromHeader(headerValue: string | null): string {
  if (headerValue === null) {
    return "documento-clinica-chang.pdf";
  }
  const match = /filename="([^"]+)"/i.exec(headerValue);
  if (match?.[1] !== undefined && match[1].trim().length > 0) {
    return match[1].trim();
  }
  return "documento-clinica-chang.pdf";
}

export function DocumentDownloadClient({ token, brandName }: DocumentDownloadClientProps) {
  const [status, setStatus] = useState<PageStatus>("loading");
  const [meta, setMeta] = useState<PublicDocumentMeta | null>(null);
  const clinicName = meta?.clinicName ?? brandName;
  const [unavailableMessage, setUnavailableMessage] = useState<string>(
    "Este link de documento expirou, foi revogado ou atingiu o limite de tentativas.",
  );

  const [cpfLast4, setCpfLast4] = useState("");
  const [downloading, setDownloading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [downloadSuccess, setDownloadSuccess] = useState<{
    readonly objectUrl: string;
    readonly filename: string;
  } | null>(null);

  const inputRef = useRef<HTMLInputElement | null>(null);
  const objectUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (objectUrlRef.current !== null) {
        URL.revokeObjectURL(objectUrlRef.current);
      }
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    async function loadMeta(): Promise<void> {
      try {
        const response = await fetch(`/api/public/documento/${encodeURIComponent(token)}`, {
          method: "GET",
          cache: "no-store",
          signal: controller.signal,
        });

        const payload: unknown = await response.json().catch(() => null);

        if (!response.ok) {
          const errPayload = payload as ApiErrorPayload | null;
          setUnavailableMessage(
            errPayload?.error?.message ??
              "Este link de documento expirou, foi revogado ou atingiu o limite de tentativas.",
          );
          setStatus("unavailable");
          return;
        }

        const wrapper = payload as { readonly data?: PublicDocumentMeta } | null;
        if (wrapper?.data === undefined) {
          setUnavailableMessage("Não foi possível carregar os dados deste documento.");
          setStatus("unavailable");
          return;
        }

        setMeta(wrapper.data);
        setStatus("ready");
      } catch (error: unknown) {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
        setUnavailableMessage(
          "Não foi possível conectar ao servidor. Verifique sua internet e tente novamente.",
        );
        setStatus("unavailable");
      }
    }

    void loadMeta();

    return () => {
      controller.abort();
    };
  }, [token]);

  const handleDownload = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    setErrorMessage(null);

    const digits = cpfLast4.replace(/\D/g, "").slice(0, 4);
    if (digits.length !== 4) {
      setErrorMessage("Informe os 4 últimos dígitos do CPF.");
      inputRef.current?.focus();
      return;
    }

    setDownloading(true);

    try {
      const response = await fetch(`/api/public/documento/${encodeURIComponent(token)}/download`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ cpfLast4: digits }),
      });

      if (!response.ok) {
        const payload: unknown = await response.json().catch(() => null);
        const errPayload = payload as ApiErrorPayload | null;

        if (response.status === 410) {
          setUnavailableMessage(
            errPayload?.error?.message ??
              "Este link de documento expirou, foi revogado ou atingiu o limite de tentativas.",
          );
          setStatus("unavailable");
          return;
        }

        setErrorMessage(
          errPayload?.error?.message ??
            "Dígitos do CPF incorretos. Confira os 4 últimos números e tente novamente.",
        );
        inputRef.current?.focus();
        inputRef.current?.select();
        return;
      }

      const rawBlob = await response.blob();
      const pdfBlob = new Blob([rawBlob], { type: "application/pdf" });
      const filename = extractFilenameFromHeader(response.headers.get("Content-Disposition"));

      if (objectUrlRef.current !== null) {
        URL.revokeObjectURL(objectUrlRef.current);
      }

      const objectUrl = URL.createObjectURL(pdfBlob);
      objectUrlRef.current = objectUrl;
      setDownloadSuccess({ objectUrl, filename });

      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = filename;
      anchor.rel = "noopener";
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
    } catch {
      setErrorMessage(
        "Erro de conexão ao baixar o documento. Verifique sua internet e tente novamente.",
      );
    } finally {
      setDownloading(false);
    }
  };

  return (
    <main className="flex min-h-screen flex-col justify-center bg-neutral-50 px-4 py-8 text-neutral-900 sm:py-14">
      <div className="mx-auto w-full max-w-md">
        <header className="mb-6 flex flex-col items-center text-center">
          <ClinicaChangLogo variant="full" aquaAccent name={clinicName} />
        </header>

        {status === "loading" && (
          <section
            aria-busy="true"
            className="rounded-2xl border border-neutral-200 bg-white p-6 shadow-[0_8px_28px_rgba(20,26,24,0.06)] sm:p-8"
          >
            <div className="flex flex-col items-center gap-3 py-8 text-center">
              <span
                aria-hidden="true"
                className="h-9 w-9 animate-spin rounded-full border-[3px] border-neutral-100 border-t-primary-600"
              />
              <p className="text-sm font-medium text-neutral-600">
                Carregando informações do documento...
              </p>
            </div>
          </section>
        )}

        {status === "unavailable" && (
          <section className="rounded-2xl border border-neutral-200 bg-white p-6 shadow-[0_8px_28px_rgba(20,26,24,0.06)] sm:p-8">
            <div className="flex flex-col items-center text-center">
              <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-primary-50 text-primary-700">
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
                  <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                  <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                </svg>
              </div>
              <h1 className="text-xl font-bold tracking-[-0.02em] text-neutral-900">
                Documento indisponível
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-neutral-600">{unavailableMessage}</p>
              <p className="mt-4 rounded-xl bg-neutral-50 px-4 py-3 text-xs leading-relaxed text-neutral-700">
                Para sua segurança, os links de documentos são temporários. Solicite um novo envio à
                recepção da clínica caso ainda precise do arquivo.
              </p>
            </div>
          </section>
        )}

        {status === "ready" && meta !== null && (
          <section className="rounded-2xl border border-neutral-200 bg-white p-6 shadow-[0_8px_28px_rgba(20,26,24,0.06)] sm:p-7">
            <div className="mb-6 flex items-start gap-3.5 border-b border-neutral-100 pb-5">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary-50 text-primary-700">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  className="h-5 w-5"
                  stroke="currentColor"
                  strokeWidth={2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                  <polyline points="14 2 14 8 20 8" />
                  <line x1="16" y1="13" x2="8" y2="13" />
                  <line x1="16" y1="17" x2="8" y2="17" />
                </svg>
              </div>
              <div className="min-w-0">
                <h1 className="text-xl font-bold leading-snug tracking-[-0.02em] text-neutral-900">
                  {meta.title}
                </h1>
                <p className="mt-0.5 text-sm text-neutral-600">{meta.clinicName}</p>
              </div>
            </div>

            <dl className="mb-6 grid grid-cols-2 gap-3 rounded-xl bg-neutral-50 p-3.5 text-sm">
              <div>
                <dt className="text-xs font-medium text-neutral-600">Paciente</dt>
                <dd className="mt-0.5 font-semibold text-neutral-900">{meta.patientInitials}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-neutral-600">Disponível até</dt>
                <dd className="mt-0.5 font-semibold text-neutral-900 tabular-nums">
                  {formatExpiryBahia(meta.expiresAt)}
                </dd>
              </div>
            </dl>

            <form onSubmit={handleDownload} noValidate className="space-y-4">
              <div>
                <label
                  htmlFor="cpfLast4"
                  className="mb-1.5 block text-sm font-semibold text-neutral-900"
                >
                  Últimos 4 dígitos do CPF
                </label>
                <p id="cpfLast4-hint" className="mb-2.5 text-xs leading-relaxed text-neutral-600">
                  Para confirmar sua identidade e liberar o arquivo PDF, informe os 4 últimos
                  números do CPF do paciente.
                </p>
                <input
                  ref={inputRef}
                  id="cpfLast4"
                  name="cpfLast4"
                  type="text"
                  inputMode="numeric"
                  enterKeyHint="done"
                  pattern="\d{4}"
                  maxLength={4}
                  autoComplete="one-time-code"
                  value={cpfLast4}
                  onChange={(e) => {
                    const digitsOnly = e.target.value.replace(/\D/g, "").slice(0, 4);
                    setCpfLast4(digitsOnly);
                    if (errorMessage !== null) {
                      setErrorMessage(null);
                    }
                  }}
                  placeholder="0000"
                  aria-invalid={errorMessage !== null || undefined}
                  aria-describedby={
                    errorMessage !== null ? "cpfLast4-hint cpfLast4-error" : "cpfLast4-hint"
                  }
                  className="w-full rounded-xl border border-neutral-200 bg-white px-4 py-3 text-center text-2xl font-bold tracking-[0.45em] text-neutral-900 tabular-nums placeholder:tracking-[0.45em] placeholder:text-neutral-400 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/20"
                />

                {errorMessage !== null && (
                  <p
                    id="cpfLast4-error"
                    role="alert"
                    className="mt-2 flex items-center gap-1.5 text-xs font-medium text-danger-700"
                  >
                    <svg
                      viewBox="0 0 24 24"
                      fill="none"
                      className="h-3.5 w-3.5 shrink-0"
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
                    <span>{errorMessage}</span>
                  </p>
                )}
              </div>

              <button
                type="submit"
                disabled={downloading || cpfLast4.length !== 4}
                className="flex w-full items-center justify-center gap-2 rounded-xl bg-primary-600 px-5 py-3.5 text-sm font-semibold text-white shadow-[0_6px_18px_rgba(20,26,24,0.18)] transition-colors hover:bg-primary-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary-600 disabled:cursor-not-allowed disabled:opacity-55"
              >
                {downloading ? (
                  <span
                    aria-hidden="true"
                    className="h-4 w-4 animate-spin rounded-full border-2 border-white/30 border-t-white"
                  />
                ) : (
                  <svg
                    viewBox="0 0 24 24"
                    fill="none"
                    className="h-4 w-4"
                    stroke="currentColor"
                    strokeWidth={2.2}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
                    <polyline points="7 10 12 15 17 10" />
                    <line x1="12" y1="15" x2="12" y2="3" />
                  </svg>
                )}
                <span>{downloading ? "Preparando PDF..." : "Baixar PDF"}</span>
              </button>
            </form>

            {downloadSuccess !== null && (
              <div
                role="status"
                className="mt-4 rounded-xl border border-primary-300 bg-primary-50 p-3.5 text-xs text-neutral-900"
              >
                <p className="font-semibold text-primary-700">Download iniciado com sucesso!</p>
                <p className="mt-1 text-neutral-700">
                  Se o PDF não abriu automaticamente,{" "}
                  <a
                    href={downloadSuccess.objectUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="font-semibold text-primary-700 underline underline-offset-2 hover:text-neutral-900"
                  >
                    toque aqui para abrir
                  </a>
                  .
                </p>
              </div>
            )}
          </section>
        )}

        <footer className="mt-6 text-center text-xs text-neutral-600">
          Documento protegido por verificação de CPF · {clinicName}
        </footer>
      </div>
    </main>
  );
}
