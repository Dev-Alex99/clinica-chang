"use client";

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { ClinicaChangLogo } from "@/components/brand/clinica-chang-logo";

interface PublicConsentData {
  readonly id: string;
  readonly clinicName: string;
  readonly title: string;
  readonly bodyText: string;
  readonly patientDisplayName: string;
  readonly professionalName: string;
  readonly councilLabel: string;
  readonly expiresAt: string;
}

interface SignedConsentData {
  readonly id: string;
  readonly status: "SIGNED";
  readonly signedAt: string;
  readonly contentHash: string;
}

interface ApiErrorDetail {
  readonly path: string;
  readonly message: string;
}

interface ApiErrorPayload {
  readonly code: string;
  readonly message: string;
  readonly details?: readonly ApiErrorDetail[];
}

type PageState =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly data: PublicConsentData }
  | {
      readonly kind: "signed";
      readonly data: PublicConsentData;
      readonly result: SignedConsentData;
      readonly signerName: string;
    }
  | {
      readonly kind: "error";
      readonly status: number;
      readonly code: string;
      readonly message: string;
    };

interface Point {
  readonly x: number;
  readonly y: number;
}

const INK_COLOR = "#263547";
const CANVAS_BG = "#FFFFFF";
const STROKE_WIDTH = 2.4;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parseApiError(payload: unknown, fallbackMessage: string): ApiErrorPayload {
  if (isRecord(payload) && isRecord(payload.error)) {
    const err = payload.error;
    const code = typeof err.code === "string" ? err.code : "UNKNOWN_ERROR";
    const message =
      typeof err.message === "string" && err.message.trim().length > 0
        ? err.message
        : fallbackMessage;

    const details: ApiErrorDetail[] = [];
    if (Array.isArray(err.details)) {
      for (const item of err.details) {
        if (
          isRecord(item) &&
          typeof item.path === "string" &&
          typeof item.message === "string"
        ) {
          details.push({ path: item.path, message: item.message });
        }
      }
    }

    return details.length > 0 ? { code, message, details } : { code, message };
  }

  return { code: "UNKNOWN_ERROR", message: fallbackMessage };
}

function parsePublicConsentData(payload: unknown): PublicConsentData | null {
  if (!isRecord(payload) || !isRecord(payload.data)) {
    return null;
  }
  const d = payload.data;
  if (
    typeof d.id !== "string" ||
    typeof d.clinicName !== "string" ||
    typeof d.title !== "string" ||
    typeof d.bodyText !== "string" ||
    typeof d.patientDisplayName !== "string" ||
    typeof d.professionalName !== "string" ||
    typeof d.councilLabel !== "string" ||
    typeof d.expiresAt !== "string"
  ) {
    return null;
  }

  return {
    id: d.id,
    clinicName: d.clinicName,
    title: d.title,
    bodyText: d.bodyText,
    patientDisplayName: d.patientDisplayName,
    professionalName: d.professionalName,
    councilLabel: d.councilLabel,
    expiresAt: d.expiresAt,
  };
}

function parseSignedConsentData(payload: unknown): SignedConsentData | null {
  if (!isRecord(payload) || !isRecord(payload.data)) {
    return null;
  }
  const d = payload.data;
  if (
    typeof d.id !== "string" ||
    d.status !== "SIGNED" ||
    typeof d.signedAt !== "string" ||
    typeof d.contentHash !== "string"
  ) {
    return null;
  }

  return {
    id: d.id,
    status: d.status,
    signedAt: d.signedAt,
    contentHash: d.contentHash,
  };
}

function formatCpfInput(raw: string): string {
  const digits = raw.replace(/\D/g, "").slice(0, 11);
  if (digits.length <= 3) return digits;
  if (digits.length <= 6) return `${digits.slice(0, 3)}.${digits.slice(3)}`;
  if (digits.length <= 9) {
    return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6)}`;
  }
  return `${digits.slice(0, 3)}.${digits.slice(3, 6)}.${digits.slice(6, 9)}-${digits.slice(9)}`;
}

function formatDateTimePtBr(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

function formatFullTimestampPtBr(isoString: string): string {
  const date = new Date(isoString);
  if (Number.isNaN(date.getTime())) {
    return isoString;
  }
  return new Intl.DateTimeFormat("pt-BR", {
    day: "2-digit",
    month: "long",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(date);
}

function CheckCircleIcon({ className = "h-6 w-6" }: { readonly className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.85}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <circle cx="12" cy="12" r="9.5" />
      <path d="M8.5 12.3l2.4 2.4 4.8-5.2" />
    </svg>
  );
}

function AlertCircleIcon({ className = "h-5 w-5" }: { readonly className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.85}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <circle cx="12" cy="12" r="9.5" />
      <path d="M12 8v4.5" />
      <circle cx="12" cy="16" r="0.6" fill="currentColor" />
    </svg>
  );
}

function ClockIcon({ className = "h-5 w-5" }: { readonly className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.85}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <circle cx="12" cy="12" r="9.5" />
      <path d="M12 7.5V12l3 2" />
    </svg>
  );
}

function PenLineIcon({ className = "h-4 w-4" }: { readonly className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.85}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}

function RotateCcwIcon({ className = "h-4 w-4" }: { readonly className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.85}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
    </svg>
  );
}

function ShieldCheckIcon({ className = "h-4 w-4" }: { readonly className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.85}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M12 2.75l7.5 3.25v5.5c0 4.6-3.1 8.6-7.5 9.75-4.4-1.15-7.5-5.15-7.5-9.75V6L12 2.75Z" />
      <path d="M9 12.2l2 2 4-4.2" />
    </svg>
  );
}

export interface ConsentSignClientProps {
  readonly token: string;
}

export function ConsentSignClient({ token }: ConsentSignClientProps) {
  const [pageState, setPageState] = useState<PageState>({ kind: "loading" });
  const [signerName, setSignerName] = useState("");
  const [signerCpf, setSignerCpf] = useState("");
  const [accepted, setAccepted] = useState(false);
  const [hasDrawn, setHasDrawn] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const logicalSizeRef = useRef<{ width: number; height: number }>({
    width: 600,
    height: 220,
  });
  const isDrawingRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const lastPointRef = useRef<Point | null>(null);
  const lastMidPointRef = useRef<Point | null>(null);

  const initializeCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;

    const rect = canvas.getBoundingClientRect();
    const logicalWidth = Math.max(300, Math.round(rect.width));
    const logicalHeight = Math.max(180, Math.round(rect.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    logicalSizeRef.current = { width: logicalWidth, height: logicalHeight };
    canvas.width = Math.round(logicalWidth * dpr);
    canvas.height = Math.round(logicalHeight * dpr);

    const ctx = canvas.getContext("2d");
    if (ctx === null) return;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = CANVAS_BG;
    ctx.fillRect(0, 0, logicalWidth, logicalHeight);
    ctx.strokeStyle = INK_COLOR;
    ctx.fillStyle = INK_COLOR;
    ctx.lineWidth = STROKE_WIDTH;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
  }, []);

  useEffect(() => {
    const controller = new AbortController();

    async function loadConsent() {
      setPageState({ kind: "loading" });
      try {
        const response = await fetch(
          `/api/public/termo/${encodeURIComponent(token)}`,
          {
            method: "GET",
            cache: "no-store",
            signal: controller.signal,
          },
        );

        let payload: unknown = null;
        try {
          payload = await response.json();
        } catch {
          payload = null;
        }

        if (!response.ok) {
          const parsedError = parseApiError(
            payload,
            "Não foi possível carregar o termo de consentimento.",
          );
          setPageState({
            kind: "error",
            status: response.status,
            code: parsedError.code,
            message: parsedError.message,
          });
          return;
        }

        const consentData = parsePublicConsentData(payload);
        if (consentData === null) {
          setPageState({
            kind: "error",
            status: 500,
            code: "INVALID_RESPONSE",
            message:
              "Recebemos uma resposta inesperada do servidor. Tente recarregar a página.",
          });
          return;
        }

        setSignerName(consentData.patientDisplayName);
        setPageState({ kind: "ready", data: consentData });
      } catch (error: unknown) {
        if (error instanceof DOMException && error.name === "AbortError") {
          return;
        }
        setPageState({
          kind: "error",
          status: 0,
          code: "NETWORK_ERROR",
          message:
            "Não foi possível conectar ao servidor. Verifique sua conexão com a internet e tente novamente.",
        });
      }
    }

    void loadConsent();

    return () => {
      controller.abort();
    };
  }, [token]);

  useEffect(() => {
    if (pageState.kind !== "ready") return;
    const rafId = window.requestAnimationFrame(() => {
      initializeCanvas();
    });
    return () => {
      window.cancelAnimationFrame(rafId);
    };
  }, [pageState.kind, initializeCanvas]);

  const getCanvasPoint = useCallback(
    (event: ReactPointerEvent<HTMLCanvasElement>): Point | null => {
      const canvas = canvasRef.current;
      if (canvas === null) return null;

      const rect = canvas.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return null;

      const { width, height } = logicalSizeRef.current;
      return {
        x: ((event.clientX - rect.left) / rect.width) * width,
        y: ((event.clientY - rect.top) / rect.height) * height,
      };
    },
    [],
  );

  const handlePointerDown = useCallback(
    (event: ReactPointerEvent<HTMLCanvasElement>) => {
      if (isSubmitting) return;
      if (event.pointerType === "mouse" && event.button !== 0) return;

      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d") ?? null;
      const point = getCanvasPoint(event);
      if (canvas === null || ctx === null || point === null) return;

      event.preventDefault();
      try {
        canvas.setPointerCapture(event.pointerId);
      } catch {
        // Ignore capture failures on browsers without full pointer capture support
      }

      isDrawingRef.current = true;
      activePointerIdRef.current = event.pointerId;
      lastPointRef.current = point;
      lastMidPointRef.current = point;

      ctx.fillStyle = INK_COLOR;
      ctx.beginPath();
      ctx.arc(point.x, point.y, STROKE_WIDTH * 0.52, 0, Math.PI * 2);
      ctx.fill();

      setHasDrawn(true);
      setSubmitError(null);
    },
    [getCanvasPoint, isSubmitting],
  );

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLCanvasElement>) => {
      if (!isDrawingRef.current || activePointerIdRef.current !== event.pointerId) {
        return;
      }

      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d") ?? null;
      const point = getCanvasPoint(event);
      const prevPoint = lastPointRef.current;
      const prevMid = lastMidPointRef.current;

      if (
        canvas === null ||
        ctx === null ||
        point === null ||
        prevPoint === null ||
        prevMid === null
      ) {
        return;
      }

      event.preventDefault();

      const midPoint: Point = {
        x: (prevPoint.x + point.x) / 2,
        y: (prevPoint.y + point.y) / 2,
      };

      ctx.strokeStyle = INK_COLOR;
      ctx.lineWidth = STROKE_WIDTH;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      ctx.moveTo(prevMid.x, prevMid.y);
      ctx.quadraticCurveTo(prevPoint.x, prevPoint.y, midPoint.x, midPoint.y);
      ctx.stroke();

      lastPointRef.current = point;
      lastMidPointRef.current = midPoint;
    },
    [getCanvasPoint],
  );

  const finishStroke = useCallback(
    (event: ReactPointerEvent<HTMLCanvasElement>) => {
      if (!isDrawingRef.current || activePointerIdRef.current !== event.pointerId) {
        return;
      }

      const canvas = canvasRef.current;
      const ctx = canvas?.getContext("2d") ?? null;
      const point = getCanvasPoint(event);
      const prevMid = lastMidPointRef.current;

      if (ctx !== null && point !== null && prevMid !== null) {
        ctx.strokeStyle = INK_COLOR;
        ctx.lineWidth = STROKE_WIDTH;
        ctx.lineCap = "round";
        ctx.lineJoin = "round";
        ctx.beginPath();
        ctx.moveTo(prevMid.x, prevMid.y);
        ctx.lineTo(point.x, point.y);
        ctx.stroke();
      }

      if (canvas !== null) {
        try {
          if (canvas.hasPointerCapture(event.pointerId)) {
            canvas.releasePointerCapture(event.pointerId);
          }
        } catch {
          // Ignore release failures
        }
      }

      isDrawingRef.current = false;
      activePointerIdRef.current = null;
      lastPointRef.current = null;
      lastMidPointRef.current = null;
    },
    [getCanvasPoint],
  );

  const handleClearSignature = useCallback(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d") ?? null;
    if (canvas === null || ctx === null) return;

    const { width, height } = logicalSizeRef.current;
    ctx.fillStyle = CANVAS_BG;
    ctx.fillRect(0, 0, width, height);
    isDrawingRef.current = false;
    activePointerIdRef.current = null;
    lastPointRef.current = null;
    lastMidPointRef.current = null;
    setHasDrawn(false);
    setSubmitError(null);
  }, []);

  const handleSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (pageState.kind !== "ready" || isSubmitting) return;

      const trimmedName = signerName.trim();
      if (trimmedName.length < 2) {
        setSubmitError("Informe o nome completo de quem está assinando.");
        return;
      }

      if (!hasDrawn) {
        setSubmitError(
          "Desenhe sua assinatura na área indicada antes de confirmar.",
        );
        return;
      }

      if (!accepted) {
        setSubmitError(
          "Marque a confirmação de leitura e aceite do termo para prosseguir.",
        );
        return;
      }

      const canvas = canvasRef.current;
      if (canvas === null) {
        setSubmitError(
          "Não foi possível capturar a assinatura. Recarregue a página e tente novamente.",
        );
        return;
      }

      const signatureDataUrl = canvas.toDataURL("image/png");
      const trimmedCpf = signerCpf.trim();

      setIsSubmitting(true);
      setSubmitError(null);

      try {
        const response = await fetch(
          `/api/public/termo/${encodeURIComponent(token)}/sign`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              signerName: trimmedName,
              signerCpf: trimmedCpf.length > 0 ? trimmedCpf : null,
              signatureDataUrl,
              accepted: true,
            }),
          },
        );

        let payload: unknown = null;
        try {
          payload = await response.json();
        } catch {
          payload = null;
        }

        if (!response.ok) {
          const parsedError = parseApiError(
            payload,
            "Não foi possível registrar sua assinatura. Tente novamente.",
          );

          if (response.status === 404 || response.status === 410) {
            setPageState({
              kind: "error",
              status: response.status,
              code: parsedError.code,
              message: parsedError.message,
            });
            return;
          }

          const firstDetail = parsedError.details?.[0]?.message;
          setSubmitError(firstDetail ?? parsedError.message);
          return;
        }

        const signedData = parseSignedConsentData(payload);
        if (signedData === null) {
          setSubmitError(
            "A assinatura foi enviada, mas recebemos uma resposta inesperada. Confirme com a recepção.",
          );
          return;
        }

        setPageState({
          kind: "signed",
          data: pageState.data,
          result: signedData,
          signerName: trimmedName,
        });
      } catch {
        setSubmitError(
          "Falha de conexão ao enviar sua assinatura. Verifique sua internet e tente novamente.",
        );
      } finally {
        setIsSubmitting(false);
      }
    },
    [accepted, hasDrawn, isSubmitting, pageState, signerCpf, signerName, token],
  );

  if (pageState.kind === "loading") {
    return (
      <main className="min-h-screen bg-[#F4FAFB] px-4 py-8 sm:px-6 sm:py-12">
        <div className="mx-auto max-w-2xl">
          <div className="mb-6 flex items-center justify-center sm:justify-start">
            <ClinicaChangLogo variant="full" aquaAccent />
          </div>
          <div
            role="status"
            aria-live="polite"
            className="rounded-2xl border border-[#C3E7EC] bg-white p-6 shadow-[0_12px_36px_-14px_rgba(38,53,71,0.12)] sm:p-8"
          >
            <div className="flex items-center gap-3 text-[#1E7A84]">
              <span className="h-5 w-5 animate-spin rounded-full border-2 border-[#9ED8DF] border-t-[#1E7A84]" />
              <span className="text-sm font-medium text-[#263547]">
                Carregando termo de consentimento...
              </span>
            </div>
            <div className="mt-6 space-y-3">
              <div className="h-6 w-3/4 animate-pulse rounded-md bg-[#E6F6F8]" />
              <div className="h-4 w-1/2 animate-pulse rounded-md bg-[#E6F6F8]/80" />
              <div className="mt-5 h-44 w-full animate-pulse rounded-xl bg-[#F4FAFB]" />
            </div>
          </div>
        </div>
      </main>
    );
  }

  if (pageState.kind === "error") {
    const isAlreadySigned = pageState.code === "CONSENT_TERM_ALREADY_SIGNED";
    const isExpired = pageState.code === "CONSENT_TERM_EXPIRED";

    const heading = isAlreadySigned
      ? "Este termo já foi assinado"
      : isExpired
        ? "Link de assinatura expirado"
        : "Termo de consentimento indisponível";

    const recoveryText = isAlreadySigned
      ? "A assinatura já foi registrada e o documento encontra-se anexado ao prontuário na Clínica Chang. Não é necessário assinar novamente."
      : isExpired
        ? "Por segurança, cada link de assinatura é válido por 24 horas. Solicite um novo link à recepção ou ao profissional responsável."
        : "Verifique se o endereço foi copiado por completo ou solicite um novo link de assinatura à equipe da Clínica Chang.";

    return (
      <main className="min-h-screen bg-[#F4FAFB] px-4 py-8 sm:px-6 sm:py-12">
        <div className="mx-auto max-w-2xl">
          <header className="mb-6 flex items-center justify-center sm:justify-start">
            <ClinicaChangLogo variant="full" aquaAccent />
          </header>

          <section className="rounded-2xl border border-[#C3E7EC] bg-white p-6 shadow-[0_12px_36px_-14px_rgba(38,53,71,0.12)] sm:p-8">
            <div
              className={`inline-flex h-12 w-12 items-center justify-center rounded-full ${
                isAlreadySigned
                  ? "bg-[#E6F6F8] text-[#1E7A84]"
                  : "bg-[#FDF2F2] text-[#9F1239]"
              }`}
            >
              {isAlreadySigned ? (
                <CheckCircleIcon className="h-6 w-6" />
              ) : isExpired ? (
                <ClockIcon className="h-6 w-6" />
              ) : (
                <AlertCircleIcon className="h-6 w-6" />
              )}
            </div>

            <h1 className="mt-4 text-balance text-xl font-bold tracking-[-0.02em] text-[#263547] sm:text-2xl">
              {heading}
            </h1>

            <p className="mt-2.5 text-[15px] leading-relaxed text-[#355362]">
              {pageState.message}
            </p>

            <p className="mt-3 text-sm leading-relaxed text-[#476072]">
              {recoveryText}
            </p>

            {pageState.status === 0 && (
              <div className="mt-6">
                <button
                  type="button"
                  onClick={() => window.location.reload()}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-[#263547] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#1B2735] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E7A84]"
                >
                  Tentar novamente
                </button>
              </div>
            )}
          </section>
        </div>
      </main>
    );
  }

  if (pageState.kind === "signed") {
    const { data, result, signerName: confirmedSignerName } = pageState;
    const verificationCode = result.contentHash.slice(0, 16).toUpperCase();

    return (
      <main className="min-h-screen bg-[#F4FAFB] px-4 py-8 sm:px-6 sm:py-12">
        <div className="mx-auto max-w-2xl">
          <header className="mb-6 flex items-center justify-center sm:justify-start">
            <ClinicaChangLogo variant="full" aquaAccent />
          </header>

          <section
            aria-live="polite"
            className="rounded-2xl border border-[#C3E7EC] bg-white p-6 shadow-[0_14px_40px_-14px_rgba(38,53,71,0.14)] sm:p-8"
          >
            <div className="inline-flex h-12 w-12 items-center justify-center rounded-full bg-[#E6F6F8] text-[#1E7A84]">
              <CheckCircleIcon className="h-7 w-7" />
            </div>

            <h1 className="mt-4 text-balance text-2xl font-bold tracking-[-0.025em] text-[#263547]">
              Termo assinado com sucesso!
            </h1>

            <p className="mt-2.5 text-[15px] leading-relaxed text-[#355362]">
              O documento já foi anexado ao seu prontuário na Clínica Chang.
            </p>

            <dl className="mt-6 divide-y divide-[#E6F6F8] rounded-xl border border-[#C3E7EC] bg-[#F8FCFD] px-4 py-1 text-sm sm:px-5">
              <div className="flex flex-col gap-0.5 py-3 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                <dt className="font-medium text-[#476072]">Documento</dt>
                <dd className="font-semibold text-[#263547] sm:text-right">
                  {data.title}
                </dd>
              </div>
              <div className="flex flex-col gap-0.5 py-3 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                <dt className="font-medium text-[#476072]">Paciente</dt>
                <dd className="font-semibold text-[#263547] sm:text-right">
                  {data.patientDisplayName}
                </dd>
              </div>
              <div className="flex flex-col gap-0.5 py-3 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                <dt className="font-medium text-[#476072]">Assinado por</dt>
                <dd className="font-semibold text-[#263547] sm:text-right">
                  {confirmedSignerName}
                </dd>
              </div>
              <div className="flex flex-col gap-0.5 py-3 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                <dt className="font-medium text-[#476072]">Data e horário</dt>
                <dd className="font-semibold tabular-nums text-[#263547] sm:text-right">
                  {formatFullTimestampPtBr(result.signedAt)}
                </dd>
              </div>
              <div className="flex flex-col gap-0.5 py-3 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
                <dt className="font-medium text-[#476072]">
                  Código de integridade
                </dt>
                <dd className="font-mono text-xs font-semibold tracking-wider text-[#1E7A84] sm:text-right">
                  {verificationCode}
                </dd>
              </div>
            </dl>

            <p className="mt-5 flex items-center gap-2 text-xs text-[#476072]">
              <ShieldCheckIcon className="h-4 w-4 shrink-0 text-[#1E7A84]" />
              <span>
                Você já pode fechar esta janela ou devolver o dispositivo à
                equipe da clínica.
              </span>
            </p>
          </section>
        </div>
      </main>
    );
  }

  const { data } = pageState;
  const canSubmit =
    !isSubmitting &&
    signerName.trim().length >= 2 &&
    hasDrawn &&
    accepted;

  return (
    <main className="min-h-screen bg-[#F4FAFB] px-4 py-6 sm:px-6 sm:py-10">
      <div className="mx-auto max-w-2xl">
        <header className="mb-5 flex flex-wrap items-center justify-between gap-3">
          <ClinicaChangLogo variant="full" aquaAccent />
          <span className="inline-flex items-center gap-1.5 rounded-full border border-[#C3E7EC] bg-[#E6F6F8] px-3 py-1 text-xs font-medium tabular-nums text-[#1E7A84]">
            <ClockIcon className="h-3.5 w-3.5 shrink-0" />
            <span>Válido até {formatDateTimePtBr(data.expiresAt)}</span>
          </span>
        </header>

        <article className="overflow-hidden rounded-2xl border border-[#C3E7EC] bg-white shadow-[0_14px_40px_-14px_rgba(38,53,71,0.12)]">
          <div className="px-5 pt-6 pb-5 sm:px-8 sm:pt-7">
            <h1 className="text-balance text-xl font-bold leading-snug tracking-[-0.02em] text-[#263547] sm:text-2xl">
              {data.title}
            </h1>
          </div>

          <dl className="grid grid-cols-1 gap-4 border-y border-[#C3E7EC]/80 bg-[#E6F6F8]/55 px-5 py-4 sm:grid-cols-2 sm:px-8">
            <div>
              <dt className="text-xs font-semibold text-[#1E7A84]">Paciente</dt>
              <dd className="mt-0.5 text-sm font-semibold text-[#263547]">
                {data.patientDisplayName}
              </dd>
            </div>
            <div>
              <dt className="text-xs font-semibold text-[#1E7A84]">
                Profissional responsável
              </dt>
              <dd className="mt-0.5 text-sm font-semibold text-[#263547]">
                {data.professionalName}
              </dd>
              <dd className="text-xs font-medium text-[#355362]">
                {data.councilLabel}
              </dd>
            </div>
          </dl>

          <div className="px-5 py-6 sm:px-8">
            <h2 className="text-sm font-semibold text-[#263547]">
              Leia atentamente o termo completo
            </h2>

            <div
              role="region"
              tabIndex={0}
              aria-label="Texto completo do Termo de Consentimento"
              className="mt-2.5 max-h-[380px] overflow-y-auto rounded-xl border border-[#C3E7EC] bg-[#F8FCFD] p-4 text-[15px] leading-[1.68] whitespace-pre-wrap text-[#263547] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E7A84] sm:max-h-[420px] sm:p-5"
            >
              {data.bodyText}
            </div>

            <form
              onSubmit={handleSubmit}
              noValidate
              className="mt-7 space-y-5 border-t border-[#E6F6F8] pt-6"
            >
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label
                    htmlFor="signer-name"
                    className="block text-sm font-semibold text-[#263547]"
                  >
                    Nome completo do assinante
                  </label>
                  <input
                    id="signer-name"
                    name="signerName"
                    type="text"
                    required
                    autoComplete="name"
                    enterKeyHint="next"
                    aria-describedby="signer-name-hint"
                    maxLength={160}
                    value={signerName}
                    onChange={(event) => {
                      setSignerName(event.target.value);
                      if (submitError !== null) setSubmitError(null);
                    }}
                    disabled={isSubmitting}
                    placeholder="Digite o nome completo"
                    className="mt-1.5 block min-h-[46px] w-full rounded-xl border border-[#C3E7EC] bg-white px-3.5 py-2.5 text-[15px] text-[#263547] placeholder:text-[#5B7485] caret-[#1E7A84] transition-colors focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60 disabled:cursor-not-allowed disabled:bg-[#F4FAFB]"
                  />
                  <p id="signer-name-hint" className="mt-1 text-xs text-[#476072]">
                    Caso o responsável legal esteja assinando, informe o nome
                    completo do responsável.
                  </p>
                </div>

                <div className="sm:col-span-2">
                  <label
                    htmlFor="signer-cpf"
                    className="block text-sm font-semibold text-[#263547]"
                  >
                    CPF do assinante (opcional)
                  </label>
                  <input
                    id="signer-cpf"
                    name="signerCpf"
                    type="text"
                    inputMode="numeric"
                    autoComplete="off"
                    enterKeyHint="done"
                    maxLength={14}
                    value={signerCpf}
                    onChange={(event) => {
                      setSignerCpf(formatCpfInput(event.target.value));
                      if (submitError !== null) setSubmitError(null);
                    }}
                    disabled={isSubmitting}
                    placeholder="000.000.000-00"
                    className="mt-1.5 block min-h-[46px] w-full rounded-xl border border-[#C3E7EC] bg-white px-3.5 py-2.5 text-[15px] tabular-nums text-[#263547] placeholder:text-[#5B7485] caret-[#1E7A84] transition-colors focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]/60 disabled:cursor-not-allowed disabled:bg-[#F4FAFB] sm:max-w-xs"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between gap-3">
                  <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-[#263547]">
                    <PenLineIcon className="h-4 w-4 text-[#1E7A84]" />
                    <span>Assinatura</span>
                  </span>
                  <button
                    type="button"
                    onClick={handleClearSignature}
                    disabled={!hasDrawn || isSubmitting}
                    className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#C3E7EC] bg-white px-3 py-1.5 text-xs font-semibold text-[#263547] transition-colors hover:border-[#9ED8DF] hover:bg-[#E6F6F8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E7A84] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <RotateCcwIcon className="h-3.5 w-3.5" />
                    <span>Limpar assinatura</span>
                  </button>
                </div>

                <div
                  className={`relative mt-2 overflow-hidden rounded-xl border-2 bg-white transition-colors ${
                    hasDrawn
                      ? "border-[#1E7A84]"
                      : "border-dashed border-[#9ED8DF]"
                  }`}
                >
                  <canvas
                    ref={canvasRef}
                    onPointerDown={handlePointerDown}
                    onPointerMove={handlePointerMove}
                    onPointerUp={finishStroke}
                    onPointerCancel={finishStroke}
                    aria-label="Área para desenhar sua assinatura"
                    style={{ touchAction: "none" }}
                    className="block h-[200px] w-full cursor-crosshair select-none sm:h-[220px]"
                  />

                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute right-6 bottom-9 left-6 border-b border-[#C3E7EC]"
                  />

                  {!hasDrawn && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-4 text-center"
                    >
                      <span className="text-sm font-medium text-[#476072]">
                        Assine aqui com o dedo, caneta ou mouse
                      </span>
                    </div>
                  )}
                </div>
              </div>

              <label
                htmlFor="consent-accepted"
                className="flex min-h-[48px] cursor-pointer items-start gap-3 rounded-xl border border-[#C3E7EC] bg-[#F8FCFD] p-3.5 transition-colors hover:bg-[#E6F6F8]/60"
              >
                <input
                  id="consent-accepted"
                  name="accepted"
                  type="checkbox"
                  checked={accepted}
                  onChange={(event) => {
                    setAccepted(event.target.checked);
                    if (submitError !== null) setSubmitError(null);
                  }}
                  disabled={isSubmitting}
                  className="mt-0.5 h-5 w-5 shrink-0 rounded border-[#9ED8DF] accent-[#1E7A84] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E7A84]"
                />
                <span className="text-sm leading-snug font-medium text-[#263547]">
                  Li e concordo integralmente com o Termo de Consentimento acima
                </span>
              </label>

              {submitError !== null && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 rounded-xl border border-[#FECDD3] bg-[#FFF1F2] px-4 py-3 text-sm text-[#9F1239]"
                >
                  <AlertCircleIcon className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{submitError}</span>
                </div>
              )}

              <div className="pt-1">
                <button
                  type="submit"
                  disabled={!canSubmit}
                  className="inline-flex min-h-[50px] w-full items-center justify-center gap-2 rounded-xl bg-[#263547] px-6 py-3 text-base font-semibold text-white shadow-[0_8px_20px_-8px_rgba(38,53,71,0.45)] transition-colors hover:bg-[#1B2735] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E7A84] disabled:cursor-not-allowed disabled:bg-[#263547]/45 disabled:shadow-none"
                >
                  {isSubmitting ? (
                    <>
                      <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
                      <span>Registrando assinatura...</span>
                    </>
                  ) : (
                    <span>Assinar Termo</span>
                  )}
                </button>

                <p className="mt-3 flex items-center justify-center gap-1.5 text-center text-xs text-[#476072]">
                  <ShieldCheckIcon className="h-3.5 w-3.5 shrink-0 text-[#1E7A84]" />
                  <span>
                    Documento protegido e arquivado diretamente no prontuário da{" "}
                    {data.clinicName}.
                  </span>
                </p>
              </div>
            </form>
          </div>
        </article>
      </div>
    </main>
  );
}
