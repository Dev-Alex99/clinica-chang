"use client";

import Image from "next/image";
import { useRef, useState } from "react";
import type { FormEvent } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { CopyIcon } from "@/components/ui/icons";
import { InlineAlert } from "@/components/ui/inline-alert";
import { apiFetch } from "@/lib/client/api-fetch";
import { DisabledUntilHydrated } from "@/components/ui/hydration";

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
    errorMessage !== null ? <InlineAlert tone="error">{errorMessage}</InlineAlert> : null;

  if (step.name === "intro") {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-sm text-neutral-700">
          Você vai precisar de um aplicativo autenticador no celular, como Google Authenticator,
          Microsoft Authenticator ou 2FAS. Depois, cada login pedirá o código de 6 dígitos que o
          aplicativo mostra.
        </p>
        {error}
        <div className="grid">
          <Button variant="primary" loading={isBusy} onClick={() => void startEnrollment()}>
            Configurar aplicativo autenticador
          </Button>
        </div>
      </div>
    );
  }

  if (step.name === "scan") {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-sm text-neutral-700">
          No aplicativo autenticador, adicione uma conta e escaneie o QR code abaixo.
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
          <summary className="cursor-pointer font-medium text-neutral-900">
            Não consegue escanear?
          </summary>
          <p className="mt-2">Escolha “inserir chave de configuração” no aplicativo e digite:</p>
          <p
            className="mt-1 font-mono text-base font-semibold tracking-wider break-all text-neutral-900"
            aria-label="Chave de configuração"
          >
            {formatSecret(step.secret)}
          </p>
        </details>
        <form
          method="post"
          noValidate
          onSubmit={(event) => void confirmCode(event)}
          className="flex flex-col gap-4"
        >
          <DisabledUntilHydrated>
            <Field
              label="Código de 6 dígitos"
              hint="Digite o código que o aplicativo mostra agora."
            >
              {(control) => (
                <input
                  {...control}
                  className={`${control.className} font-mono text-base tracking-[0.2em]`}
                  data-autofocus
                  name="totp"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="\d{6}"
                  maxLength={6}
                  spellCheck={false}
                  required
                  value={code}
                  onChange={(event) => {
                    setCode(event.target.value);
                  }}
                />
              )}
            </Field>
            {error}
            <div className="grid">
              <Button type="submit" variant="primary" loading={isBusy}>
                Ativar verificação em duas etapas
              </Button>
            </div>
          </DisabledUntilHydrated>
        </form>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <InlineAlert tone="success">Verificação em duas etapas ativada.</InlineAlert>
      <div>
        <h3 className="text-base font-semibold text-neutral-900">
          Guarde seus códigos de recuperação
        </h3>
        <p className="mt-1 text-sm text-neutral-700">
          Se perder o celular, use um destes códigos no lugar do código do aplicativo. Cada um vale
          uma única vez. Eles não serão mostrados novamente.
        </p>
      </div>
      <ul
        aria-label="Códigos de recuperação"
        className="grid grid-cols-1 gap-1.5 rounded-lg border border-neutral-200 bg-neutral-50 p-3 font-mono text-sm font-semibold text-neutral-900 tabular-nums sm:grid-cols-2"
      >
        {step.recoveryCodes.map((recoveryCode) => (
          <li key={recoveryCode}>{recoveryCode}</li>
        ))}
      </ul>
      <div className="flex flex-wrap items-center gap-3">
        <Button icon={<CopyIcon />} onClick={() => void copyRecoveryCodes(step.recoveryCodes)}>
          Copiar códigos
        </Button>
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
          className="mt-0.5 size-4 shrink-0 accent-primary-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600"
        />
        Guardei meus códigos de recuperação em local seguro.
      </label>
      <div className="grid">
        <Button variant="primary" disabled={!savedCodes} onClick={onFinished}>
          {finishLabel}
        </Button>
      </div>
    </div>
  );
}
