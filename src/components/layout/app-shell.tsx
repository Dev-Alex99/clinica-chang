"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { ReactNode } from "react";
import { InboxCountBadge } from "@/components/atendimento/home/inbox-count-badge";
import { ClinicaChangLogo } from "@/components/brand/clinica-chang-logo";
import { DEFAULT_IDLE_TIMEOUT_MS, InactivityLock } from "@/components/layout/inactivity-lock";
import { TvPairingModal } from "@/components/layout/tv-pairing-modal";
import { MfaSettingsDialog } from "@/components/auth/mfa-settings-dialog";
import { ChangePasswordDialog } from "@/components/layout/change-password-dialog";
import { SessionExpiredDialog } from "@/components/layout/session-expired-dialog";
import { ActiveClinicProvider } from "@/components/layout/active-clinic";
import { ActiveClinicBadge } from "@/components/layout/active-clinic-badge";
import { ClinicContextChangedDialog } from "@/components/layout/clinic-context-changed-dialog";
import { PatientSearchPalette } from "@/components/shared/patient-search-palette";
import { ShortcutsHelp } from "@/components/shared/shortcuts-help";
import { rememberActiveClinic } from "@/lib/client/clinic-context";
import type { ShellClinic } from "@/lib/client/clinic-context";
import { flushUnsavedWork, hasUnsavedWork } from "@/lib/client/unsaved-changes";
import { hasAnyRole } from "@/lib/auth/roles";
import type { AuthActor, Role } from "@/lib/auth/roles";

export interface AppShellProps {
  actor: AuthActor;
  /** Active clinic of the session; mutations from this tab are bound to it. */
  clinic: ShellClinic;
  activePath: "/recepcao" | "/atendimento" | "/financeiro" | "/admin";
  children: ReactNode;
}

const ROLE_LABELS_PT_BR: Readonly<Record<Role, string>> = {
  SECRETARY: "Recepção",
  DOCTOR: "Médico(a)",
  PSYCHOLOGIST: "Psicólogo(a)",
  ADMIN: "Administração",
};

const ROLE_BADGE_CLASSES: Readonly<Record<Role, string>> = {
  SECRETARY: "bg-[#E6F6F8] text-[#1E7A84] border-[#C3E7EC]",
  DOCTOR: "bg-sky-50 text-[#263547] border-sky-200",
  PSYCHOLOGIST: "bg-indigo-50 text-indigo-800 border-indigo-200",
  ADMIN: "bg-amber-50 text-amber-800 border-amber-200",
};

function resolveActorIdentifier(actor: AuthActor): string | null {
  if (
    actor.councilType !== null &&
    actor.councilNumber !== null &&
    actor.councilNumber.trim().length > 0
  ) {
    return `${actor.councilType} ${actor.councilNumber.trim()}`;
  }

  return null;
}

export function AppShell({ actor, clinic, activePath, children }: AppShellProps) {
  // Idempotent, so safe during render: it must be set before any child can send a mutation.
  rememberActiveClinic(clinic.clinicId);
  const router = useRouter();
  const [isLoggingOut, setIsLoggingOut] = useState(false);
  const [isTvModalOpen, setIsTvModalOpen] = useState(false);
  const [isScreenLocked, setIsScreenLocked] = useState(false);
  const [isPasswordDialogOpen, setIsPasswordDialogOpen] = useState(false);
  const [isMfaDialogOpen, setIsMfaDialogOpen] = useState(false);

  const canAccessRecepcao = hasAnyRole(actor, ["SECRETARY", "ADMIN"]);
  const canAccessAtendimento = hasAnyRole(actor, ["DOCTOR", "PSYCHOLOGIST"]);
  const canAccessAdmin = hasAnyRole(actor, ["ADMIN"]);
  const actorIdentifier = resolveActorIdentifier(actor);
  const roleSummary = actor.roles.map((role) => ROLE_LABELS_PT_BR[role]).join(" • ");
  const actorLabel =
    actorIdentifier !== null
      ? roleSummary.length > 0
        ? `${actorIdentifier} · ${roleSummary}`
        : actorIdentifier
      : roleSummary.length > 0
        ? roleSummary
        : "Equipe Clínica";

  async function handleLogout(): Promise<void> {
    if (isLoggingOut) {
      return;
    }

    if (
      hasUnsavedWork() &&
      !(await flushUnsavedWork()) &&
      !window.confirm("Há alterações não salvas que serão perdidas. Sair mesmo assim?")
    ) {
      return;
    }

    setIsLoggingOut(true);
    try {
      await fetch("/api/auth/logout", {
        method: "POST",
        credentials: "same-origin",
      });
    } catch {
      // Proceed to login even if the network request fails.
    } finally {
      router.push("/login");
      router.refresh();
    }
  }

  const navLinkClass = (isActive: boolean): string =>
    `inline-flex min-h-9 items-center rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] focus-visible:ring-offset-1 ${
      isActive
        ? "bg-[#263547] text-white shadow-xs"
        : "text-[#263547]/80 hover:bg-[#E6F6F8] hover:text-[#263547]"
    }`;

  return (
    <ActiveClinicProvider displayName={clinic.displayName}>
      <div className="min-h-screen bg-[var(--surface-page)] text-[var(--brand-navy)]">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-[#263547] focus:px-3.5 focus:py-2 focus:text-sm focus:font-semibold focus:text-white focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
        >
          Pular para o conteúdo principal
        </a>
        <header className="sticky top-0 z-30 border-b border-[var(--brand-aqua-border)] bg-white/95 shadow-[0_1px_2px_rgba(38,53,71,0.04)] backdrop-blur-xs">
          <div
            aria-hidden="true"
            className="h-1 w-full bg-gradient-to-r from-[#9ED8DF] via-[#BBE5EA] to-[#9ED8DF]"
          />
          <div className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-between gap-3 px-4 py-2 sm:px-6">
            <div className="flex flex-wrap items-center gap-5">
              <Link
                href={canAccessRecepcao ? "/recepcao" : "/atendimento"}
                className="inline-flex items-center rounded-lg py-0.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] focus-visible:ring-offset-2"
              >
                {/* The clinic's name is shown next to the mark, in the badge. */}
                <ClinicaChangLogo variant="mark" aquaAccent name={clinic.displayName} />
              </Link>

              <ActiveClinicBadge clinic={clinic} />

              <nav aria-label="Principal" className="flex flex-wrap items-center gap-1">
                {canAccessRecepcao && (
                  <>
                    <Link
                      href="/recepcao"
                      aria-current={activePath === "/recepcao" ? "page" : undefined}
                      className={navLinkClass(activePath === "/recepcao")}
                    >
                      Recepção
                    </Link>
                    <Link
                      href="/financeiro"
                      aria-current={activePath === "/financeiro" ? "page" : undefined}
                      className={navLinkClass(activePath === "/financeiro")}
                    >
                      Caixa
                    </Link>
                    <button
                      type="button"
                      onClick={() => {
                        setIsTvModalOpen(true);
                      }}
                      title="Vincular e gerenciar TVs do Painel da Sala de Espera"
                      className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[#C3E7EC] bg-[#E6F6F8]/60 px-2.5 py-1.5 text-xs font-semibold text-[#1E7A84] transition-colors hover:border-[#9ED8DF] hover:bg-[#E6F6F8] hover:text-[#263547] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] focus-visible:ring-offset-1"
                    >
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
                        <rect x="2" y="3" width="20" height="14" rx="2" ry="2" />
                        <line x1="8" y1="21" x2="16" y2="21" />
                        <line x1="12" y1="17" x2="12" y2="21" />
                      </svg>
                      <span>Painel TV</span>
                    </button>
                  </>
                )}

                {canAccessAtendimento && (
                  <Link
                    href="/atendimento"
                    aria-current={activePath === "/atendimento" ? "page" : undefined}
                    className={navLinkClass(activePath === "/atendimento")}
                  >
                    Início
                    <InboxCountBadge />
                  </Link>
                )}

                {canAccessAdmin && (
                  <Link
                    href="/admin"
                    aria-current={activePath === "/admin" ? "page" : undefined}
                    className={navLinkClass(activePath === "/admin")}
                  >
                    Administração
                  </Link>
                )}
              </nav>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex flex-wrap items-center gap-2">
                {actorIdentifier !== null ? (
                  <span className="text-sm font-semibold tabular-nums text-[#263547]">
                    {actorIdentifier}
                  </span>
                ) : actor.roles.length === 0 ? (
                  <span className="text-sm font-semibold text-[#263547]">Equipe Clínica</span>
                ) : null}
                {actor.roles.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1.5">
                    {actor.roles.map((role) => (
                      <span
                        key={role}
                        className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${ROLE_BADGE_CLASSES[role]}`}
                      >
                        {ROLE_LABELS_PT_BR[role]}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => {
                  setIsPasswordDialogOpen(true);
                }}
                className="inline-flex min-h-9 items-center rounded-lg border border-[var(--brand-aqua-border)] bg-white px-3 py-1.5 text-sm font-semibold text-[#263547] transition-colors hover:border-[#9ED8DF] hover:bg-[#E6F6F8] hover:text-[#1B2735] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] focus-visible:ring-offset-1"
              >
                Alterar senha
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsMfaDialogOpen(true);
                }}
                className="inline-flex min-h-9 items-center rounded-lg border border-[var(--brand-aqua-border)] bg-white px-3 py-1.5 text-sm font-semibold text-[#263547] transition-colors hover:border-[#9ED8DF] hover:bg-[#E6F6F8] hover:text-[#1B2735] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] focus-visible:ring-offset-1"
              >
                Verificação em duas etapas
              </button>

              <button
                type="button"
                onClick={() => {
                  setIsScreenLocked(true);
                }}
                title="Bloquear tela"
                aria-label="Bloquear tela"
                className="inline-flex min-h-9 min-w-9 items-center justify-center rounded-lg border border-[var(--brand-aqua-border)] bg-white px-2.5 py-1.5 text-[#263547]/80 transition-colors hover:border-[#9ED8DF] hover:bg-[#E6F6F8] hover:text-[#1B2735] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] focus-visible:ring-offset-1"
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
                  <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                  <path d="M7 11V7a5 5 0 0 1 10 0v4" />
                </svg>
              </button>

              <button
                type="button"
                onClick={() => {
                  void handleLogout();
                }}
                disabled={isLoggingOut}
                className="inline-flex min-h-9 items-center gap-1.5 rounded-lg border border-[var(--brand-aqua-border)] bg-white px-3 py-1.5 text-sm font-semibold text-[#263547] transition-colors hover:border-[#9ED8DF] hover:bg-[#E6F6F8] hover:text-[#1B2735] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84] focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-60"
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
                <span>{isLoggingOut ? "Saindo..." : "Sair"}</span>
              </button>
            </div>
          </div>
        </header>

        <main
          id="main-content"
          tabIndex={-1}
          className="mx-auto max-w-[1600px] px-4 py-4 focus:outline-none sm:px-6"
        >
          {children}
        </main>

        {canAccessRecepcao && (
          <TvPairingModal
            isOpen={isTvModalOpen}
            onClose={() => {
              setIsTvModalOpen(false);
            }}
          />
        )}

        {isPasswordDialogOpen && (
          <ChangePasswordDialog
            onClose={() => {
              setIsPasswordDialogOpen(false);
            }}
          />
        )}

        {isMfaDialogOpen && (
          <MfaSettingsDialog
            onClose={() => {
              setIsMfaDialogOpen(false);
            }}
          />
        )}

        <ClinicContextChangedDialog
          onReload={() => {
            window.location.reload();
          }}
        />

        <SessionExpiredDialog
          userId={actor.userId}
          onLeave={() => {
            void handleLogout();
          }}
        />

        <InactivityLock
          userId={actor.userId}
          actorLabel={actorLabel}
          idleTimeoutMs={DEFAULT_IDLE_TIMEOUT_MS}
          isLocked={isScreenLocked}
          onLockChange={setIsScreenLocked}
        />
        <ShortcutsHelp />
        {(canAccessAtendimento || canAccessRecepcao) && (
          <PatientSearchPalette audience={canAccessAtendimento ? "CLINICIAN" : "RECEPTION"} />
        )}
      </div>
    </ActiveClinicProvider>
  );
}
