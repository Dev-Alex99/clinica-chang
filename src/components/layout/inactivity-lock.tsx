"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import type { FormEvent } from "react";
import { z } from "zod";
import {
  EMPTY_SECOND_FACTOR,
  isSecondFactorComplete,
  SecondFactorField,
  secondFactorPayload,
} from "@/components/auth/second-factor-field";
import type { SecondFactorValue } from "@/components/auth/second-factor-field";
import { CuraDeskLogo } from "@/components/brand/curadesk-logo";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { LockIcon, LogOutIcon } from "@/components/ui/icons";
import { InlineAlert } from "@/components/ui/inline-alert";
import { useActiveClinicName } from "@/components/layout/active-clinic";
import {
  lockServerSession,
  openScreenLockChannel,
  readSharedActivity,
  recordSharedActivity,
} from "@/lib/client/screen-lock";
import { notifySessionRestored, setScreenLockActive } from "@/lib/client/session-store";
import { signInAgain } from "@/lib/client/sign-in-again";
import { getActiveClinicId } from "@/lib/client/clinic-context";

/** A full sign-in from a locked tab stays in the clinic the tab works in. */
function preferredClinic(): { readonly clinicId?: string } {
  const clinicId = getActiveClinicId();
  return clinicId === null ? {} : { clinicId };
}

export const DEFAULT_IDLE_TIMEOUT_MS = 30 * 60 * 1000;
const ACTIVITY_THROTTLE_MS = 1_000;

const ACTIVITY_EVENTS = ["mousemove", "keydown", "mousedown", "touchstart"] as const;

const loginErrorSchema = z.object({
  error: z.string(),
  code: z.string().optional(),
});

export interface InactivityLockProps {
  /** Signed-in user; a full re-login from the lock screen must match it. */
  readonly userId: string;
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
  userId,
  actorEmail = null,
  actorLabel,
  idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS,
  isLocked: controlledLocked,
  onLockChange,
}: InactivityLockProps) {
  const router = useRouter();
  const clinicName = useActiveClinicName();
  const titleId = useId();
  const descriptionId = useId();

  const [uncontrolledLocked, setUncontrolledLocked] = useState(false);
  const [password, setPassword] = useState("");
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [isUnlocking, setIsUnlocking] = useState(false);
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [needsFullLogin, setNeedsFullLogin] = useState(false);
  const [email, setEmail] = useState("");
  const [secondFactor, setSecondFactor] = useState<SecondFactorValue | null>(null);
  const lockRequestRef = useRef<Promise<void>>(Promise.resolve());
  const isRemoteChangeRef = useRef(false);
  const channelRef = useRef<ReturnType<typeof openScreenLockChannel> | null>(null);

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

  const lockStateRef = useRef({ isLocked, setLocked });
  lockStateRef.current = { isLocked, setLocked };

  // Mirror lock and unlock across tabs.
  useEffect(() => {
    const channel = openScreenLockChannel((message) => {
      const nextLocked = message === "locked";
      if (message === "unlocked") {
        notifySessionRestored();
      }
      if (lockStateRef.current.isLocked !== nextLocked) {
        isRemoteChangeRef.current = true;
        lockStateRef.current.setLocked(nextLocked);
      }
    });
    channelRef.current = channel;
    return () => {
      channel.close();
      channelRef.current = null;
    };
  }, []);

  // Lock the session on the server too, so reloading cannot bypass the lock screen.
  useEffect(() => {
    const isRemote = isRemoteChangeRef.current;
    isRemoteChangeRef.current = false;
    if (!isLocked) {
      return;
    }
    setScreenLockActive(true);
    setNeedsFullLogin(false);
    if (!isRemote) {
      channelRef.current?.post("locked");
      lockRequestRef.current = lockServerSession();
    }
    return () => {
      setScreenLockActive(false);
    };
  }, [isLocked]);

  // Manage idle timer and passive user activity listeners while unlocked.
  useEffect(() => {
    if (isLocked || idleTimeoutMs <= 0) {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      return;
    }

    const idleMs = (): number =>
      Date.now() - Math.max(lastActivityAtRef.current, readSharedActivity());

    const scheduleLockCheck = (delayMs: number): void => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }

      timerRef.current = window.setTimeout(
        () => {
          const elapsed = idleMs();
          if (elapsed >= idleTimeoutMs) {
            setLocked(true);
          } else {
            scheduleLockCheck(idleTimeoutMs - elapsed);
          }
        },
        Math.max(100, delayMs),
      );
    };

    lastActivityAtRef.current = Date.now();
    lastThrottleAtRef.current = lastActivityAtRef.current;
    recordSharedActivity(lastActivityAtRef.current);
    scheduleLockCheck(idleTimeoutMs);

    const handleActivity = (): void => {
      const now = Date.now();
      if (now - lastThrottleAtRef.current < ACTIVITY_THROTTLE_MS) {
        return;
      }
      lastThrottleAtRef.current = now;
      lastActivityAtRef.current = now;
      recordSharedActivity(now);
      scheduleLockCheck(idleTimeoutMs);
    };

    const handleVisibilityChange = (): void => {
      if (document.visibilityState !== "visible") {
        return;
      }
      const elapsed = idleMs();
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

  function finishUnlock(): void {
    setPassword("");
    setErrorMessage(null);
    lastActivityAtRef.current = Date.now();
    recordSharedActivity(lastActivityAtRef.current);
    notifySessionRestored();
    channelRef.current?.post("unlocked");
    setLocked(false);
  }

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

    // A late lock request must not land on top of the new session.
    await lockRequestRef.current;

    if (needsFullLogin) {
      if (secondFactor !== null && !isSecondFactorComplete(secondFactor)) {
        setIsUnlocking(false);
        setErrorMessage("Informe o código de verificação completo.");
        return;
      }
      const result = await signInAgain(
        email.trim(),
        password,
        userId,
        secondFactor !== null ? secondFactorPayload(secondFactor) : undefined,
      );
      setIsUnlocking(false);
      if (result.ok) {
        setPassword("");
        setSecondFactor(null);
        finishUnlock();
      } else if (result.secondFactorRequired === true) {
        setSecondFactor(EMPTY_SECOND_FACTOR);
      } else if (secondFactor !== null) {
        setSecondFactor({ kind: secondFactor.kind, code: "" });
        setErrorMessage(result.message);
      } else {
        setPassword("");
        setErrorMessage(result.message);
      }
      return;
    }

    const trimmedEmail = actorEmail?.trim() ?? "";
    const payload =
      trimmedEmail.length > 0
        ? { identifier: trimmedEmail, password, ...preferredClinic() }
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
        if (parsedError.success && parsedError.data.code === "SESSION_EXPIRED") {
          setNeedsFullLogin(true);
          setErrorMessage("Sessão expirada. Informe seu e-mail e sua senha para continuar.");
        } else if (parsedError.success) {
          setErrorMessage(parsedError.data.error);
        } else if (response.status === 429) {
          setErrorMessage("Muitas tentativas de acesso. Aguarde alguns minutos e tente novamente.");
        } else if (response.status === 401) {
          setErrorMessage("Senha incorreta. Tente novamente.");
        } else {
          setErrorMessage("Não foi possível desbloquear no momento. Tente novamente.");
        }
        setPassword("");
        passwordInputRef.current?.focus();
        return;
      }

      finishUnlock();
    } catch {
      setErrorMessage("Erro de conexão com o servidor. Verifique sua rede e tente novamente.");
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
      className="m-auto w-[calc(100%-2rem)] max-w-[420px] overflow-y-auto overscroll-contain rounded-lg border border-neutral-200 bg-white p-0 text-neutral-900 shadow-[0_24px_48px_-12px_rgba(20,26,24,0.35)] backdrop:overflow-hidden backdrop:overscroll-contain backdrop:bg-neutral-950/55 backdrop:backdrop-blur-md"
    >
      {isLocked ? (
        <>
          {/* Platform brand, with the active clinic as context */}
          <div className="flex flex-col items-center border-b border-neutral-200 px-6 py-5 text-center">
            <CuraDeskLogo className="h-8 w-auto" />
            <p className="mt-2 text-sm font-medium text-neutral-700">{clinicName}</p>
            <h2
              id={titleId}
              className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-neutral-200 bg-neutral-50 px-3 py-1 text-sm font-semibold text-neutral-900"
            >
              <span className="text-primary-700">
                <LockIcon size="sm" />
              </span>
              Tela bloqueada por segurança
            </h2>
          </div>

          <div className="flex flex-col gap-4 p-6">
            <div className="rounded-lg border border-neutral-200 bg-neutral-50 px-4 py-3 text-center">
              <p className="text-xs text-neutral-600">Sessão ativa</p>
              <p className="mt-0.5 text-sm font-semibold text-neutral-900">{actorLabel}</p>
              {trimmedEmail.length > 0 && (
                <p className="mt-0.5 truncate text-xs text-neutral-600">{trimmedEmail}</p>
              )}
            </div>

            <p id={descriptionId} className="text-center text-sm text-neutral-600">
              Digite sua senha para continuar de onde parou sem perder os dados preenchidos na tela.
            </p>

            {errorMessage !== null && <InlineAlert tone="error">{errorMessage}</InlineAlert>}

            <form
              method="post"
              onSubmit={(event) => {
                void handleUnlock(event);
              }}
              className="flex flex-col gap-4"
              noValidate
            >
              {needsFullLogin && (
                <Field label="E-mail">
                  {(control) => (
                    <input
                      {...control}
                      name="email"
                      type="email"
                      inputMode="email"
                      autoComplete="username"
                      autoCapitalize="none"
                      spellCheck={false}
                      required
                      value={email}
                      onChange={(event) => {
                        setEmail(event.target.value);
                      }}
                    />
                  )}
                </Field>
              )}

              <Field label="Senha">
                {(control) => (
                  <input
                    {...control}
                    ref={passwordInputRef}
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
                  />
                )}
              </Field>

              {needsFullLogin && secondFactor !== null && (
                <SecondFactorField
                  value={secondFactor}
                  onChange={setSecondFactor}
                  disabled={isUnlocking || isLoggingOut}
                />
              )}

              <div className="grid gap-2">
                <Button
                  type="submit"
                  variant="primary"
                  loading={isUnlocking}
                  disabled={isLoggingOut}
                >
                  Desbloquear
                </Button>
                <Button
                  variant="ghost"
                  icon={<LogOutIcon />}
                  loading={isLoggingOut}
                  disabled={isUnlocking}
                  onClick={() => {
                    void handleLogout();
                  }}
                >
                  Sair da conta
                </Button>
              </div>
            </form>
          </div>

          <div className="border-t border-neutral-200 bg-neutral-50 px-6 py-2.5 text-center text-xs text-neutral-600">
            {clinicName} · Proteção de prontuário eletrônico
          </div>
        </>
      ) : null}
    </dialog>
  );
}
