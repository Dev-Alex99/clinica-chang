"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { z } from "zod";
import { ClinicaChangLogo } from "@/components/brand/clinica-chang-logo";

export const DEFAULT_IDLE_TIMEOUT_MS = 30 * 60 * 1000;
const ACTIVITY_THROTTLE_MS = 1_000;

const ACTIVITY_EVENTS = [
  "mousemove",
  "keydown",
  "mousedown",
  "touchstart",
] as const;

const loginErrorSchema = z.object({
  error: z.string(),
});

export interface InactivityLockProps {
  /** Optional email/identifier for the signed-in user; falls back to current session unlock. */
  readonly actorEmail?: string | null;
  /** Human-readable label shown on the lock card (e.g., council registration and role). */
  readonly actorLabel: string;
  /** Inactivity threshold in milliseconds before auto-locking (defaults to 30 minutes). */
  readonly idleTimeoutMs?: number;
  /** Optional controlled lock state (used by the header 1-click lock button). */
  readonly isLocked?: boolean;
  /** Callback fired whenever the lock state changes. */
  readonly onLockChange?: (locked: boolean) => void;
}

export function InactivityLock({
  actorEmail = null,
  actorLabel,
  idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS,
  isLocked: controlledLocked,
  onLockChange,
}: InactivityLockProps) {
  const router = useRouter();
  const titleId = useId();
  const descriptionId = useId();
  const passwordInputId = useId();

  const [uncontrolledLocked, setUncontrolledLocked] = useState(false);
  const [password, setPassword] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const dialogRef = useRef<HTMLDialogElement>(null);
  const passwordInputRef = useRef<HTMLInputElement>(null);
  const lastActivityAtRef = useRef<number>(Date.now());
  const lastThrottleAtRef = useRef<number>(0);
  const timerRef = useRef<number | null>(null);
  const onLockChangeRef = useRef(onLockChange);
  onLockChangeRef.current = onLockChange;

  const isLocked = controlledLocked ?? uncontrolledLocked;

  const setLocked = useCallback(
    (nextLocked: boolean) => {
      if (controlledLocked === undefined) {
        setUncontrolledLocked(nextLocked);
      }
      onLockChangeRef.current?.(nextLocked);
    },
    [controlledLocked],
  );

  // Manage idle timer and passive user activity listeners while unlocked.
  useEffect(() => {
    if (isLocked || idleTimeoutMs <= 0) {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      return;
    }

    const scheduleLockCheck = (delayMs: number): void => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }

      timerRef.current = window.setTimeout(() => {
        const elapsed = Date.now() - lastActivityAtRef.current;
        if (elapsed >= idleTimeoutMs) {
          setLocked(true);
        } else {
          scheduleLockCheck(idleTimeoutMs - elapsed);
        }
      }, Math.max(100, delayMs));
    };

    lastActivityAtRef.current = Date.now();
    lastThrottleAtRef.current = lastActivityAtRef.current;
    scheduleLockCheck(idleTimeoutMs);

    const handleActivity = (): void => {
      const now = Date.now();
      if (now - lastThrottleAtRef.current < ACTIVITY_THROTTLE_MS) {
        return;
      }
      lastThrottleAtRef.current = now;
      lastActivityAtRef.current = now;
      scheduleLockCheck(idleTimeoutMs);
    };

    const handleVisibilityChange = (): void => {
      if (document.visibilityState !== "visible") {
        return;
      }
      const elapsed = Date.now() - lastActivityAtRef.current;
      if (elapsed >= idleTimeoutMs) {
        setLocked(true);
      } else {
        scheduleLockCheck(idleTimeoutMs - elapsed);
      }
    };

    for (const eventName of ACTIVITY_EVENTS) {
      window.addEventListener(eventName, handleActivity, { passive: true });
    }
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      for (const eventName of ACTIVITY_EVENTS) {
        window.removeEventListener(eventName, handleActivity);
      }
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [idleTimeoutMs, isLocked, setLocked]);

  // Sync native <dialog> modal state and focus password field whenever the screen locks.
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) {
      return;
    }

    dialog.setAttribute("closedby", "none");

    if (!isLocked) {
      if (dialog.open) {
        dialog.close();
      }
      return;
    }

    if (!dialog.open) {
      dialog.showModal();
    }

    setPassword("");
    setErrorMessage(null);

    const focusTimer = window.setTimeout(() => {
      passwordInputRef.current?.focus();
    }, 30);

    return () => {
      window.clearTimeout(focusTimer);
    };
  }, [isLocked]);

  async function handleUnlock(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (isUnlocking || isLoggingOut) {
      return;
    }

    if (password.length === 0) {
      setErrorMessage("Digite sua senha para desbloquear a tela.");
      passwordInputRef.current?.focus();
      return;
    }

    setIsUnlocking(true);
    setErrorMessage(null);

    const trimmedEmail = actorEmail?.trim() ?? "";
    const payload =
      trimmedEmail.length > 0
        ? { identifier: trimmedEmail, password }
        : { unlockCurrentSession: true, password };

    try {
      const response = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(payload),
      });

      const rawBody: unknown = await response.json().catch(() => null);

      if (!response.ok) {
        const parsedError = loginErrorSchema.safeParse(rawBody);
        if (parsedError.success) {
          setErrorMessage(parsedError.data.error);
        } else if (response.status === 429) {
          setErrorMessage(
            "Muitas tentativas de acesso. Aguarde alguns minutos e tente novamente.",
          );
        } else if (response.status === 401) {
          setErrorMessage("Senha incorreta. Tente novamente.");
        } else {
          setErrorMessage(
            "Não foi possível desbloquear no momento. Tente novamente.",
          );
        }
        setPassword("");
        passwordInputRef.current?.focus();
        return;
      }

      setPassword("");
      setErrorMessage(null);
      lastActivityAtRef.current = Date.now();
      setLocked(false);
    } catch {
      setErrorMessage(
        "Erro de conexão com o servidor. Verifique sua rede e tente novamente.",
      );
    } finally {
      setIsUnlocking(false);
    }
  }

  async function handleLogout(): Promise<void> {
    if (isLoggingOut) {
      return;
    }

    setIsLoggingOut(true);
    setErrorMessage(null);

    try {
      await fetch("/api/auth/logout", {
        method: "POST",
        credentials: "same-origin",
      });
    } catch {
      // Proceed to login even if the network request fails.
    } finally {
      setPassword("");
      router.push("/login");
      router.refresh();
    }
  }

  const trimmedEmail = actorEmail?.trim() ?? "";

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      onCancel={(event) => {
        event.preventDefault();
      }}
      onClose={() => {
        const dialog = dialogRef.current;
        if (isLocked && dialog !== null && !dialog.open) {
          dialog.showModal();
        }
      }}
      className="m-auto w-[calc(100%-2rem)] max-w-[420px] overflow-hidden overscroll-contain rounded-2xl border border-[#C3E7EC] bg-white p-0 text-[#263547] shadow-[0_24px_48px_-12px_rgba(38,53,71,0.35)] backdrop:overflow-hidden backdrop:overscroll-contain backdrop:bg-[#263547]/55 backdrop:backdrop-blur-md"
    >
      {isLocked ? (
        <>
        {/* Coastal-aqua brand header band */}
        <div className="border-b border-[#C3E7EC] bg-gradient-to-br from-[#9ED8DF] via-[#BCE6EB] to-[#D7F1F4] px-6 py-5 text-center">
          <div className="flex flex-col items-center">
            <ClinicaChangLogo variant="full" />
            <div className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-[#263547]/15 bg-white/80 px-3 py-1 text-xs font-semibold text-[#263547] shadow-2xs">
              <svg
                aria-hidden="true"
                className="h-3.5 w-3.5 text-[#1E7A84]"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.2"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                <path d="M7 11V7a5 5 0 0 1 10 0v4" />
              </svg>
              <span id={titleId}>Tela bloqueada por segurança</span>
            </div>
          </div>
        </div>

        {/* Body */}
        <div className="space-y-4 p-6">
          <div className="rounded-xl border border-[#C3E7EC] bg-[#F4FAFB] px-4 py-3 text-center">
            <p className="text-xs font-medium uppercase tracking-wide text-[#476072]">
              Sessão ativa
            </p>
            <p className="mt-0.5 text-sm font-bold text-[#263547]">{actorLabel}</p>
            {trimmedEmail.length > 0 && (
              <p className="mt-0.5 truncate text-xs text-[#476072]">{trimmedEmail}</p>
            )}
          </div>

          <p
            id={descriptionId}
            className="text-center text-xs leading-relaxed text-[#476072]"
          >
            Digite sua senha para continuar de onde parou sem perder os dados
            preenchidos na tela.
          </p>

          {errorMessage !== null && (
            <div
              role="alert"
              className="rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-sm font-medium text-red-800"
            >
              {errorMessage}
            </div>
          )}

          <form
            onSubmit={(event) => {
              void handleUnlock(event);
            }}
            className="space-y-4"
            noValidate
          >
            <div>
              <label
                htmlFor={passwordInputId}
                className="mb-1.5 block text-sm font-semibold text-[#263547]"
              >
                Senha
              </label>
              <input
                ref={passwordInputRef}
                id={passwordInputId}
                name="password"
                type="password"
                autoComplete="current-password"
                enterKeyHint="done"
                required
                disabled={isUnlocking || isLoggingOut}
                value={password}
                onChange={(event) => {
                  setPassword(event.target.value);
                  if (errorMessage !== null) {
                    setErrorMessage(null);
                  }
                }}
                placeholder="Digite sua senha para desbloquear"
                className="block min-h-10 w-full rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm text-[#263547] placeholder:text-slate-500 transition-colors focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#1E7A84]/25 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:opacity-70"
              />
            </div>

            <div className="flex flex-col gap-2.5">
              <button
                type="submit"
                disabled={isUnlocking || isLoggingOut}
                className="inline-flex min-h-10 w-full items-center justify-center rounded-lg bg-[#263547] px-4 py-2 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#1B2735] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {isUnlocking ? "Desbloqueando..." : "Desbloquear"}
              </button>

              <button
                type="button"
                onClick={() => {
                  void handleLogout();
                }}
                disabled={isUnlocking || isLoggingOut}
                className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-lg border border-[#C3E7EC] bg-white px-4 py-2 text-sm font-semibold text-[#263547] transition-colors hover:border-[#9ED8DF] hover:bg-[#E6F6F8] hover:text-[#1B2735] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-60"
              >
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
                  <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                  <polyline points="16 17 21 12 16 7" />
                  <line x1="21" y1="12" x2="9" y2="12" />
                </svg>
                <span>{isLoggingOut ? "Saindo..." : "Sair da Conta"}</span>
              </button>
            </div>
          </form>
        </div>

        {/* Clinic footer */}
        <div className="border-t border-[#C3E7EC]/70 bg-[#F4FAFB] px-6 py-2.5 text-center text-xs text-[#263547]/75">
          Clínica Chang • Proteção de Prontuário Eletrônico
        </div>
        </>
      ) : null}
    </dialog>
  );
}
