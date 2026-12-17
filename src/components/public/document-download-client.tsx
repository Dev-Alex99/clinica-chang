"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { ClockIcon, DocumentIcon, DownloadIcon } from "@/components/ui/icons";
import { InlineAlert } from "@/components/ui/inline-alert";
import { LoadingState } from "@/components/ui/loading-state";
import {
  NETWORK_ERROR,
  isAbortError,
  parsePublicApiError,
  readJson,
  type PublicApiError,
} from "./public-api";
import { PublicLinkStatus, problemFromApiError } from "./public-link-status";
import { PublicPageShell } from "./public-page-shell";
import { DisabledUntilHydrated } from "@/components/ui/hydration";
import { timedFetch } from "@/lib/client/timed-fetch";

interface DocumentDownloadClientProps {
  readonly token: string;
  /** The clinic that issued the link; `null` when the token finds none. */
  readonly clinicName: string | null;
  /** That clinic's privacy notice, linked in the footer; `null` when the token finds none. */
  readonly privacyNoticeHref: string | null;
  readonly platformName: string;
}

const metaResponseSchema = z.object({
  data: z.object({
    clinicName: z.string(),
    title: z.string(),
    patientInitials: z.string(),
    expiresAt: z.string(),
  }),
});

type PublicDocumentMeta = z.infer<typeof metaResponseSchema>["data"];

type PageState =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly meta: PublicDocumentMeta }
  | { readonly kind: "unavailable"; readonly error: PublicApiError };

const UNAVAILABLE_FALLBACK =
  "Este link de documento expirou, foi revogado ou atingiu o limite de tentativas.";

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
  const match = headerValue === null ? null : /filename="([^"]+)"/i.exec(headerValue);
  const filename = match?.[1]?.trim() ?? "";
  return filename.length > 0 ? filename : "documento.pdf";
}

export function DocumentDownloadClient({
  token,
  clinicName,
  privacyNoticeHref,
  platformName,
}: DocumentDownloadClientProps) {
  const [pageState, setPageState] = useState<PageState>({ kind: "loading" });
  const [cpfLast4, setCpfLast4] = useState("");
  const [downloading, setDownloading] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [downloadSuccess, setDownloadSuccess] = useState<string | null>(null);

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
        const response = await timedFetch(`/api/public/documento/${encodeURIComponent(token)}`, {
          method: "GET",
          cache: "no-store",
          signal: controller.signal,
        });
        const payload = await readJson(response);

        if (!response.ok) {
          setPageState({
            kind: "unavailable",
            error: parsePublicApiError(response.status, payload, UNAVAILABLE_FALLBACK),
          });
          return;
        }

        const parsed = metaResponseSchema.safeParse(payload);
        setPageState(
          parsed.success
            ? { kind: "ready", meta: parsed.data.data }
            : {
                kind: "unavailable",
                error: parsePublicApiError(500, null, "Não foi possível carregar o documento."),
              },
        );
      } catch (error: unknown) {
        if (isAbortError(error)) return;
        setPageState({ kind: "unavailable", error: NETWORK_ERROR });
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

    if (cpfLast4.length !== 4) {
      setErrorMessage("Informe os 4 últimos dígitos do CPF.");
      inputRef.current?.focus();
      return;
    }

    setDownloading(true);

    try {
      const response = await timedFetch(
        `/api/public/documento/${encodeURIComponent(token)}/download`,
        {
          method: "POST",
          timeout: "long",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ cpfLast4 }),
        },
      );

      if (!response.ok) {
        const error = parsePublicApiError(
          response.status,
          await readJson(response),
          "Dígitos do CPF incorretos. Confira os 4 últimos números e tente novamente.",
        );
        if (response.status === 410) {
          setPageState({ kind: "unavailable", error });
          return;
        }
        setErrorMessage(error.message);
        inputRef.current?.focus();
        inputRef.current?.select();
        return;
      }

      const pdfBlob = new Blob([await response.blob()], { type: "application/pdf" });
      const filename = extractFilenameFromHeader(response.headers.get("Content-Disposition"));

      if (objectUrlRef.current !== null) {
        URL.revokeObjectURL(objectUrlRef.current);
      }
      const objectUrl = URL.createObjectURL(pdfBlob);
      objectUrlRef.current = objectUrl;
      setDownloadSuccess(objectUrl);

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

  const headerClinic = pageState.kind === "ready" ? pageState.meta.clinicName : clinicName;

  return (
    <PublicPageShell
      clinicName={headerClinic}
      platformName={platformName}
      privacyNoticeHref={privacyNoticeHref}
      width="sm"
    >
      {pageState.kind === "loading" ? (
        <div className="rounded-lg border border-neutral-200 bg-white p-6">
          <LoadingState label="Carregando informações do documento" rows={4} />
        </div>
      ) : null}

      {pageState.kind === "unavailable" ? (
        <PublicLinkStatus
          subject="documento"
          problem={problemFromApiError(pageState.error.status, pageState.error.code)}
          message={pageState.error.message}
          onRetry={() => window.location.reload()}
        />
      ) : null}

      {pageState.kind === "ready" ? (
        <section className="flex flex-col gap-6 rounded-lg border border-neutral-200 bg-white p-6">
          <div className="flex items-start gap-3">
            <span className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-primary-50 text-primary-700">
              <DocumentIcon size="lg" />
            </span>
            <h1 className="min-w-0 pt-1.5 text-xl font-semibold text-neutral-900">
              {pageState.meta.title}
            </h1>
          </div>

          <dl className="grid grid-cols-2 gap-4 border-y border-neutral-200 py-4 text-sm">
            <div>
              <dt className="text-neutral-600">Paciente</dt>
              <dd className="mt-0.5 font-semibold text-neutral-900">
                {pageState.meta.patientInitials}
              </dd>
            </div>
            <div>
              <dt className="flex items-center gap-1 text-neutral-600">
                <ClockIcon size="sm" />
                Disponível até
              </dt>
              <dd className="mt-0.5 font-semibold text-neutral-900 tabular-nums">
                {formatExpiryBahia(pageState.meta.expiresAt)}
              </dd>
            </div>
          </dl>

          <form method="post" onSubmit={handleDownload} noValidate className="flex flex-col gap-4">
            <DisabledUntilHydrated>
              <Field
                label="Últimos 4 dígitos do CPF"
                hint="Para liberar o PDF, confirme os 4 últimos números do CPF do paciente."
                error={errorMessage ?? undefined}
              >
                {(control) => (
                  <input
                    {...control}
                    ref={inputRef}
                    className={`${control.className} max-w-40 text-center text-xl font-semibold tracking-[0.3em] tabular-nums`}
                    name="cpfLast4"
                    type="text"
                    inputMode="numeric"
                    enterKeyHint="done"
                    pattern="\d{4}"
                    maxLength={4}
                    autoComplete="off"
                    required
                    value={cpfLast4}
                    onChange={(event) => {
                      setCpfLast4(event.target.value.replace(/\D/g, "").slice(0, 4));
                      if (errorMessage !== null) setErrorMessage(null);
                    }}
                  />
                )}
              </Field>

              <div className="grid">
                <Button
                  type="submit"
                  variant="primary"
                  icon={<DownloadIcon />}
                  loading={downloading}
                >
                  Baixar PDF
                </Button>
              </div>
            </DisabledUntilHydrated>
          </form>

          {downloadSuccess !== null ? (
            <InlineAlert tone="success" title="Download iniciado">
              Se o PDF não abriu,{" "}
              <a
                href={downloadSuccess}
                target="_blank"
                rel="noopener noreferrer"
                className="font-semibold underline underline-offset-2"
              >
                toque aqui para abrir
              </a>
              .
            </InlineAlert>
          ) : null}
        </section>
      ) : null}
    </PublicPageShell>
  );
}
