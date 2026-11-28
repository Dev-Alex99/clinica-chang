"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { ReactNode } from "react";
import { hasAnyRole } from "@/lib/auth/roles";
import type { AuthActor, Role } from "@/lib/auth/roles";

export interface AppShellProps {
  actor: AuthActor;
  activePath: "/recepcao" | "/atendimento";
  children: ReactNode;
}

const ROLE_LABELS_PT_BR: Readonly<Record<Role, string>> = {
  SECRETARY: "Recepção",
  DOCTOR: "Médico(a)",
  PSYCHOLOGIST: "Psicólogo(a)",
  ADMIN: "Administração",
};

const ROLE_BADGE_CLASSES: Readonly<Record<Role, string>> = {
  SECRETARY: "bg-teal-50 text-teal-800 border-teal-200",
  DOCTOR: "bg-sky-50 text-sky-800 border-sky-200",
  PSYCHOLOGIST: "bg-indigo-50 text-indigo-800 border-indigo-200",
  ADMIN: "bg-amber-50 text-amber-800 border-amber-200",
};

function resolveActorDisplayLabel(actor: AuthActor): string {
  if (
    actor.councilType !== null &&
    actor.councilNumber !== null &&
    actor.councilNumber.trim().length > 0
  ) {
    return `${actor.councilType} ${actor.councilNumber}`;
  }

  const primaryRole = actor.activeRole ?? actor.roles[0];
  if (primaryRole !== undefined) {
    return ROLE_LABELS_PT_BR[primaryRole];
  }

  return "Equipe Clínica";
}

export function AppShell({ actor, activePath, children }: AppShellProps) {
  const router = useRouter();
  const [isLoggingOut, setIsLoggingOut] = useState(false);

  const canAccessRecepcao = hasAnyRole(actor, ["SECRETARY", "ADMIN"]);
  const canAccessAtendimento = hasAnyRole(actor, ["DOCTOR", "PSYCHOLOGIST"]);
  const actorDisplayLabel = resolveActorDisplayLabel(actor);

  async function handleLogout(): Promise<void> {
    if (isLoggingOut) {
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

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-xs">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex items-center gap-6">
            <Link
              href={canAccessRecepcao ? "/recepcao" : "/atendimento"}
              className="flex items-center gap-2.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 rounded-lg"
            >
              <span
                aria-hidden="true"
                className="flex h-9 w-9 items-center justify-center rounded-lg bg-teal-700 text-white shadow-xs"
              >
                <svg
                  className="h-5 w-5"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M12 5v14" />
                  <path d="M5 12h14" />
                </svg>
              </span>
              <span className="flex flex-col">
                <span className="text-base font-bold tracking-tight text-slate-900">
                  Clínica Chang
                </span>
                <span className="text-[11px] font-medium text-slate-500">
                  Sistema Clínico • Bahia
                </span>
              </span>
            </Link>

            <nav aria-label="Navegação principal" className="flex items-center gap-1.5">
              {canAccessRecepcao && (
                <Link
                  href="/recepcao"
                  aria-current={activePath === "/recepcao" ? "page" : undefined}
                  className={`inline-flex min-h-10 items-center rounded-lg px-3.5 py-2 text-sm font-semibold transition-colors ${
                    activePath === "/recepcao"
                      ? "bg-teal-700 text-white shadow-xs"
                      : "text-slate-700 hover:bg-slate-100 hover:text-slate-900"
                  }`}
                >
                  Recepção
                </Link>
              )}

              {canAccessAtendimento && (
                <Link
                  href="/atendimento"
                  aria-current={activePath === "/atendimento" ? "page" : undefined}
                  className={`inline-flex min-h-10 items-center rounded-lg px-3.5 py-2 text-sm font-semibold transition-colors ${
                    activePath === "/atendimento"
                      ? "bg-teal-700 text-white shadow-xs"
                      : "text-slate-700 hover:bg-slate-100 hover:text-slate-900"
                  }`}
                >
                  Minha Fila
                </Link>
              )}
            </nav>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-slate-800">
                {actorDisplayLabel}
              </span>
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
            </div>

            <button
              type="button"
              onClick={() => {
                void handleLogout();
              }}
              disabled={isLoggingOut}
              className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-semibold text-slate-700 transition-colors hover:border-slate-400 hover:bg-slate-50 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-60"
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

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">{children}</main>
    </div>
  );
}
