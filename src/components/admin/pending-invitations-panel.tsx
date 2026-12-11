"use client";

import { useCallback, useEffect, useState } from "react";
import { z } from "zod";
import { extractApiErrorMessage } from "@/components/admin/admin-api-errors";
import { apiFetch } from "@/lib/client/api-fetch";
import { roleSchema } from "@/lib/auth/roles";
import type { Role } from "@/lib/auth/roles";

const ROLE_LABELS: Readonly<Record<Role, string>> = {
  ADMIN: "Administração",
  SECRETARY: "Recepção",
  DOCTOR: "Médico(a)",
  PSYCHOLOGIST: "Psicólogo(a)",
};

const invitationsResponseSchema = z.object({
  invitations: z.array(
    z.object({
      id: z.string(),
      maskedEmail: z.string(),
      roles: z.array(roleSchema),
      createdAt: z.string(),
      expiresAt: z.string(),
    }),
  ),
});

type PendingInvitationRow = z.infer<typeof invitationsResponseSchema>["invitations"][number];

const dateTimeFormat = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Bahia",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

function formatDateTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "—" : dateTimeFormat.format(date);
}

type Feedback = { readonly kind: "success" | "error"; readonly message: string };

export interface PendingInvitationsPanelProps {
  /** Any change reloads the list (e.g. after a new invitation). */
  readonly refreshKey: unknown;
  readonly onRevoked?: () => void;
  /** The current time, to mark expired codes; tests pass a fixed one. */
  readonly now?: Date;
}

/**
 * The clinic's invitations not yet accepted (spec 02, ticket 17): masked email, roles, when it was
 * issued and when its code expires. The ADMIN revokes one after confirming it.
 */
export function PendingInvitationsPanel({
  refreshKey,
  onRevoked,
  now,
}: PendingInvitationsPanelProps) {
  const [invitations, setInvitations] = useState<readonly PendingInvitationRow[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);

  const load = useCallback(async () => {
    setIsLoading(true);
    try {
      const response = await apiFetch("/api/v1/admin/invitations", { cache: "no-store" });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setLoadError(
          extractApiErrorMessage(json, "Não foi possível carregar os convites pendentes."),
        );
        return;
      }
      setInvitations(invitationsResponseSchema.parse(json).invitations);
      setLoadError(null);
    } catch {
      setLoadError("Erro de comunicação ao carregar os convites pendentes.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  async function revoke(invitation: PendingInvitationRow): Promise<void> {
    setRevokingId(invitation.id);
    try {
      const response = await apiFetch(
        `/api/v1/admin/invitations/${encodeURIComponent(invitation.id)}`,
        {
          method: "DELETE",
        },
      );
      if (!response.ok) {
        const json: unknown = await response.json().catch(() => null);
        setFeedback({
          kind: "error",
          message: extractApiErrorMessage(json, "Não foi possível revogar o convite."),
        });
        return;
      }
      setFeedback({ kind: "success", message: "Convite revogado; o código não funciona mais." });
      setConfirmingId(null);
      onRevoked?.();
      await load();
    } catch {
      setFeedback({ kind: "error", message: "Erro de comunicação ao revogar o convite." });
    } finally {
      setRevokingId(null);
    }
  }

  const reference = now ?? new Date();

  return (
    <section className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-xs">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-bold text-neutral-900">Convites pendentes</h2>
        <span className="rounded-full bg-primary-50 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-primary-700">
          {isLoading ? "—" : invitations.length}
        </span>
      </div>
      <p className="mt-1 text-xs text-neutral-600">
        Códigos entregues e ainda não aceitos. Revogue um código perdido ou entregue à pessoa
        errada.
      </p>

      {loadError !== null && (
        <div
          role="alert"
          className="mt-3 rounded-lg border border-danger-200 bg-danger-50 px-3 py-2 text-xs font-medium text-danger-900"
        >
          {loadError}
        </div>
      )}
      {feedback !== null && (
        <div
          role="status"
          className={`mt-3 rounded-lg border px-3 py-2 text-xs font-medium ${
            feedback.kind === "success"
              ? "border-success-200 bg-success-50 text-success-900"
              : "border-danger-200 bg-danger-50 text-danger-900"
          }`}
        >
          {feedback.message}
        </div>
      )}

      {!isLoading && loadError === null && invitations.length === 0 ? (
        <p className="mt-3 text-xs text-neutral-500">Nenhum convite pendente.</p>
      ) : (
        <div className="mt-3 overflow-x-auto">
          <table aria-label="Convites pendentes" className="w-full text-left text-xs">
            <thead className="text-[11px] uppercase tracking-wide text-neutral-500">
              <tr>
                <th scope="col" className="py-2 pr-3 font-semibold">
                  E-mail
                </th>
                <th scope="col" className="py-2 pr-3 font-semibold">
                  Perfis
                </th>
                <th scope="col" className="py-2 pr-3 font-semibold">
                  Criado em
                </th>
                <th scope="col" className="py-2 pr-3 font-semibold">
                  Expira em
                </th>
                <th scope="col" className="py-2 font-semibold">
                  <span className="sr-only">Ações</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100 text-neutral-900">
              {invitations.map((invitation) => {
                const expired = new Date(invitation.expiresAt).getTime() <= reference.getTime();
                const confirming = confirmingId === invitation.id;
                return (
                  <tr key={invitation.id}>
                    <td className="py-2 pr-3 font-medium">{invitation.maskedEmail}</td>
                    <td className="py-2 pr-3">
                      {invitation.roles.map((role) => ROLE_LABELS[role]).join(", ")}
                    </td>
                    <td className="py-2 pr-3 tabular-nums">
                      {formatDateTime(invitation.createdAt)}
                    </td>
                    <td className="py-2 pr-3 tabular-nums">
                      {expired ? (
                        <span className="rounded-full bg-neutral-100 px-2 py-0.5 font-semibold text-neutral-600">
                          Expirado
                        </span>
                      ) : (
                        formatDateTime(invitation.expiresAt)
                      )}
                    </td>
                    <td className="py-2 text-right">
                      {confirming ? (
                        <span className="inline-flex gap-1">
                          <button
                            type="button"
                            disabled={revokingId === invitation.id}
                            onClick={() => void revoke(invitation)}
                            aria-label={`Confirmar revogação de ${invitation.maskedEmail}`}
                            className="min-h-8 rounded-lg bg-danger-700 px-3 py-1 font-semibold text-white hover:bg-danger-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger-300 disabled:opacity-60"
                          >
                            Confirmar
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmingId(null)}
                            className="min-h-8 rounded-lg border border-neutral-200 px-3 py-1 font-semibold text-neutral-700 hover:bg-neutral-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                          >
                            Cancelar
                          </button>
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setFeedback(null);
                            setConfirmingId(invitation.id);
                          }}
                          aria-label={`Revogar convite de ${invitation.maskedEmail}`}
                          className="min-h-8 rounded-lg border border-danger-200 px-3 py-1 font-semibold text-danger-800 hover:bg-danger-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger-300"
                        >
                          Revogar
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
