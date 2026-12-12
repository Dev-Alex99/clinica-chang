"use client";

import { useCallback, useEffect, useState } from "react";
import { z } from "zod";
import { extractApiErrorMessage } from "@/components/admin/admin-api-errors";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { LoadingState } from "@/components/ui/loading-state";
import { Panel } from "@/components/ui/panel";
import { apiFetch } from "@/lib/client/api-fetch";
import { roleSchema } from "@/lib/auth/roles";
import type { Role } from "@/lib/auth/roles";
import {
  TABLE,
  TABLE_BODY,
  TABLE_CELL,
  TABLE_CONTAINER,
  TABLE_HEAD,
  TABLE_HEAD_CELL,
  TABLE_LEAD_CELL,
  TABLE_ROW,
} from "./admin-table";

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
    <Panel title="Convites pendentes">
      <div className="flex flex-col gap-3">
        <p className="text-sm text-neutral-600">
          Códigos entregues e ainda não aceitos. Revogue um código perdido ou entregue à pessoa
          errada.
        </p>
        {loadError === null ? null : <InlineAlert tone="error">{loadError}</InlineAlert>}
        {feedback === null ? null : (
          <InlineAlert tone={feedback.kind === "success" ? "success" : "error"}>
            {feedback.message}
          </InlineAlert>
        )}
        {isLoading ? (
          <LoadingState label="Carregando convites pendentes" rows={2} />
        ) : loadError === null && invitations.length === 0 ? (
          <p className="text-sm text-neutral-600">Nenhum convite pendente.</p>
        ) : (
          <div className={TABLE_CONTAINER}>
            <table aria-label="Convites pendentes" className={TABLE}>
              <thead className={TABLE_HEAD}>
                <tr>
                  <th scope="col" className={TABLE_HEAD_CELL}>
                    E-mail
                  </th>
                  <th scope="col" className={TABLE_HEAD_CELL}>
                    Perfis
                  </th>
                  <th scope="col" className={TABLE_HEAD_CELL}>
                    Criado em
                  </th>
                  <th scope="col" className={TABLE_HEAD_CELL}>
                    Expira em
                  </th>
                  <th scope="col" className={TABLE_HEAD_CELL}>
                    <span className="sr-only">Ações</span>
                  </th>
                </tr>
              </thead>
              <tbody className={`${TABLE_BODY} text-neutral-900`}>
                {invitations.map((invitation) => {
                  const expired = new Date(invitation.expiresAt).getTime() <= reference.getTime();
                  const confirming = confirmingId === invitation.id;
                  return (
                    <tr key={invitation.id} className={TABLE_ROW}>
                      <td className={`${TABLE_LEAD_CELL} font-medium break-all`}>
                        {invitation.maskedEmail}
                      </td>
                      <td data-label="Perfis" className={TABLE_CELL}>
                        {invitation.roles.map((role) => ROLE_LABELS[role]).join(", ")}
                      </td>
                      <td data-label="Criado em" className={`${TABLE_CELL} tabular-nums`}>
                        {formatDateTime(invitation.createdAt)}
                      </td>
                      <td data-label="Expira em" className={`${TABLE_CELL} tabular-nums`}>
                        {expired ? (
                          <span className="rounded-full border border-neutral-200 bg-neutral-100 px-2 py-0.5 text-xs font-medium text-neutral-700">
                            Expirado
                          </span>
                        ) : (
                          formatDateTime(invitation.expiresAt)
                        )}
                      </td>
                      <td className={`${TABLE_CELL} text-right @max-2xl:justify-end`}>
                        {confirming ? (
                          <span className="inline-flex gap-2">
                            <Button size="sm" onClick={() => setConfirmingId(null)}>
                              Cancelar
                            </Button>
                            <Button
                              size="sm"
                              variant="danger"
                              loading={revokingId === invitation.id}
                              onClick={() => void revoke(invitation)}
                              aria-label={`Confirmar revogação de ${invitation.maskedEmail}`}
                            >
                              Revogar
                            </Button>
                          </span>
                        ) : (
                          <Button
                            size="sm"
                            onClick={() => {
                              setFeedback(null);
                              setConfirmingId(invitation.id);
                            }}
                            aria-label={`Revogar convite de ${invitation.maskedEmail}`}
                          >
                            Revogar
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Panel>
  );
}
