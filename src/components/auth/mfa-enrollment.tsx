"use client";

import Image from "next/image";
import { useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { z } from "zod";
import { apiFetch } from "@/lib/client/api-fetch";

const enrollmentResponseSchema = z.object({
  enrollment: z.object({
    secret: z.string().min(1),
    otpauthUri: z.string().startsWith("otpauth://"),
    qrCodeDataUrl: z.string().startsWith("data:image/png;base64,"),
  }),
});
const enableResponseSchema = z.object({ recoveryCodes: z.array(z.string()).min(1) });
const errorSchema = z.object({ error: z.string() });

type Step =
  | { readonly name: "intro" }
  | { readonly name: "scan"; readonly secret: string; readonly qrCodeDataUrl: string }
  | { readonly name: "codes"; readonly recoveryCodes: readonly string[] };

const PRIMARY_BUTTON =
  "inline-flex min-h-10 items-center justify-center rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600 focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60";
const SECONDARY_BUTTON =
  "inline-flex min-h-10 items-center justify-center rounded-lg border border-neutral-300 bg-white px-4 py-2 text-sm font-semibold text-neutral-900 hover:bg-neutral-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-600";

async function readError(response: Response, fallback: string): Promise<string> {
  const parsed = errorSchema.safeParse(await response.json().catch(() => null));
  return parsed.success ? parsed.data.error : fallback;
}

/** Groups the base32 key in blocks of four, as authenticator apps display it. */
function formatSecret(secret: string): string {
  return secret.replace(/(.{4})(?=.)/g, "$1 ");
}

interface MfaEnrollmentProps {
  /** Called after the user confirms they saved the recovery codes. */
  readonly onFinished: () => void;
  readonly finishLabel: string;
}

/**
 * Three-step TOTP enrollment: scan the QR code (or type the key), confirm a first code,
 * then save the single-use recovery codes, which are shown only this once.
 */
export function MfaEnrollment({ onFinished, finishLabel }: MfaEnrollmentProps) {
  const codeHintId = useId();
  const [step, setStep] = useState<Step>({ name: "intro" });
  const [code, setCode] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);
  const [savedCodes, setSavedCodes] = useState(false);
  const [copyStatus, setCopyStatus] = useState("");
  const copyTimeoutRef = useRef<number | null>(null);

  async function startEnrollment(): Promise<void> {
    setIsBusy(true);
    setErrorMessage(null);
    try {
      const response = await apiFetch("/api/auth/mfa/setup", {
        method: "POST",
        credentials: "same-origin",
      });
      if (!response.ok) {
        setErrorMessage(await readError(response, "Não foi possível iniciar a configuração."));
        return;
      }
      const parsed = enrollmentResponseSchema.safeParse(await response.json().catch(() => null));
      if (!parsed.success) {
        setErrorMessage("Resposta inesperada do servidor.");
        return;
      }
      setStep({ name: "scan", ...parsed.data.enrollment });
    } catch {
      setErrorMessage("Erro de conexão com o servidor. Verifique sua rede.");
    } finally {
      setIsBusy(false);
    }
  }

  async function confirmCode(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!/^\d{6}$/.test(code.trim())) {
      setErrorMessage("Digite o código de 6 dígitos exibido no aplicativo.");
      return;
    }
    setIsBusy(true);
    setErrorMessage(null);
    try {
      const response = await apiFetch("/api/auth/mfa/enable", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: code.trim() }),
      });
      if (!response.ok) {
        setCode("");
        setErrorMessage(await readError(response, "Não foi possível ativar a verificação."));
        return;
      }
      const parsed = enableResponseSchema.safeParse(await response.json().catch(() => null));
      if (!parsed.success) {
        setErrorMessage("Resposta inesperada do servidor.");
        return;
      }
      setStep({ name: "codes", recoveryCodes: parsed.data.recoveryCodes });
    } catch {
      setErrorMessage("Erro de conexão com o servidor. Verifique sua rede.");
    } finally {
      setIsBusy(false);
    }
  }

  async function copyRecoveryCodes(codes: readonly string[]): Promise<void> {
    if (copyTimeoutRef.current !== null) {
      window.clearTimeout(copyTimeoutRef.current);
    }
    try {
      await navigator.clipboard.writeText(codes.join("\n"));
      setCopyStatus("Códigos copiados.");
    } catch {
      setCopyStatus("Não foi possível copiar. Anote os códigos manualmente.");
    }
    copyTimeoutRef.current = window.setTimeout(() => {
      setCopyStatus("");
    }, 4000);
  }

  const error =
    errorMessage !== null ? (
      <p
        role="alert"
        className="rounded-lg border border-danger-200 bg-danger-50 px-3 py-2 text-sm font-medium text-danger-800"
      >
        {errorMessage}
      </p>
    ) : null;

  if (step.name === "intro") {
    return (
      <div className="space-y-3">
        <p className="text-sm text-neutral-700">
          Você vai precisar de um aplicativo autenticador no celular, como Google Authenticator,
          Microsoft Authenticator ou 2FAS. Depois, cada login pedirá o código de 6 dígitos que o
          aplicativo mostra.
        </p>
        {error}
        <button
          type="button"
          disabled={isBusy}
          onClick={() => void startEnrollment()}
          className={PRIMARY_BUTTON}
        >
          {isBusy ? "Preparando..." : "Configurar aplicativo autenticador"}
        </button>
      </div>
    );
  }

  if (step.name === "scan") {
    return (
      <div className="space-y-3">
        <p className="text-sm text-neutral-700">
          1. No aplicativo autenticador, adicione uma conta e escaneie o QR code abaixo.
        </p>
        <Image
          unoptimized
          src={step.qrCodeDataUrl}
          alt="QR code para adicionar a conta ao aplicativo autenticador"
          width={200}
          height={200}
          className="mx-auto rounded-lg border border-neutral-200 bg-white p-2"
        />
        <details className="rounded-lg border border-neutral-200 px-3 py-2 text-sm text-neutral-700">
          <summary className="cursor-pointer font-semibold text-neutral-900">
            Não consegue escanear?
          </summary>
          <p className="mt-2">Escolha “inserir chave de configuração” no aplicativo e digite:</p>
          <p
            className="mt-1 break-all font-mono text-base font-semibold tracking-wider text-neutral-900"
            aria-label="Chave de configuração"
          >
            {formatSecret(step.secret)}
          </p>
        </details>
        <form noValidate onSubmit={(event) => void confirmCode(event)} className="space-y-3">
          <label className="block text-sm font-semibold text-neutral-900">
            2. Código de 6 dígitos
            <span id={codeHintId} className="block text-xs font-normal text-neutral-600">
              Digite o código que o aplicativo mostra agora.
            </span>
            <input
              data-autofocus
              name="totp"
              type="text"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="\d{6}"
              maxLength={6}
              spellCheck={false}
              required
              aria-describedby={codeHintId}
              value={code}
              onChange={(event) => {
                setCode(event.target.value);
              }}
              className="mt-1 block min-h-10 w-full rounded-lg border border-neutral-300 bg-white px-3.5 py-2 font-mono text-base tracking-[0.2em] text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-primary-600/25"
            />
          </label>
          {error}
          <button type="submit" disabled={isBusy} className={PRIMARY_BUTTON}>
            {isBusy ? "Verificando..." : "Ativar verificação em duas etapas"}
          </button>
        </form>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <p role="status" className="text-sm font-semibold text-success-800">
        Verificação em duas etapas ativada.
      </p>
      <h3 className="text-base font-bold text-neutral-900">Guarde seus códigos de recuperação</h3>
      <p className="text-sm text-neutral-700">
        Se perder o celular, use um destes códigos no lugar do código do aplicativo. Cada um vale
        uma única vez. Eles não serão mostrados novamente.
      </p>
      <ul
        aria-label="Códigos de recuperação"
        className="grid grid-cols-1 gap-1.5 rounded-lg border border-neutral-200 bg-neutral-50 p-3 font-mono text-sm font-semibold text-neutral-900 sm:grid-cols-2"
      >
        {step.recoveryCodes.map((recoveryCode) => (
          <li key={recoveryCode}>{recoveryCode}</li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void copyRecoveryCodes(step.recoveryCodes)}
          className={SECONDARY_BUTTON}
        >
          Copiar códigos
        </button>
        <span role="status" className="text-sm text-neutral-600">
          {copyStatus}
        </span>
      </div>
      <label className="flex items-start gap-2 text-sm text-neutral-900">
        <input
          type="checkbox"
          checked={savedCodes}
          onChange={(event) => {
            setSavedCodes(event.target.checked);
          }}
          className="mt-0.5 h-4 w-4 accent-primary-600"
        />
        Guardei meus códigos de recuperação em local seguro.
      </label>
      <button type="button" disabled={!savedCodes} onClick={onFinished} className={PRIMARY_BUTTON}>
        {finishLabel}
      </button>
    </div>
  );
}
