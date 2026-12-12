"use client";

import { useState } from "react";
import { ActionMenu } from "@/components/ui/action-menu";
import type { ActionMenuItem } from "@/components/ui/action-menu";
import { Button } from "@/components/ui/button";
import {
  CheckCircleIcon,
  KeyIcon,
  ShieldCheckIcon,
  UserPlusIcon,
  XCircleIcon,
} from "@/components/ui/icons";
import { InlineAlert } from "@/components/ui/inline-alert";
import { LoadingState } from "@/components/ui/loading-state";
import { Panel } from "@/components/ui/panel";
import { ActiveBadge, TagBadge } from "./admin-badges";
import { ConfirmActionDialog, DeleteRecordDialog } from "./admin-confirm-dialogs";
import {
  adminUserMutationResponseSchema,
  adminUsersResponseSchema,
  overviewResponseSchema,
} from "./admin-dtos";
import type { AdminUserDto, UserRole } from "./admin-dtos";
import { adminRequest, useAdminQuery } from "./admin-request";
import {
  TABLE,
  TABLE_BODY,
  TABLE_CELL,
  TABLE_CONTAINER,
  TABLE_HEAD,
  TABLE_HEAD_CELL,
  TABLE_LEAD_CELL,
  TABLE_MESSAGE_CELL,
  TABLE_ROW,
} from "./admin-table";
import { PendingInvitationsPanel } from "./pending-invitations-panel";
import { ResetMfaDialog, ResetPasswordDialog } from "./user-credentials-dialogs";
import { UserFormDialog } from "./user-form-dialog";

const ROLE_LABELS: Readonly<Record<UserRole, string>> = {
  SECRETARY: "Recepção",
  DOCTOR: "Médico(a)",
  PSYCHOLOGIST: "Psicólogo(a)",
  ADMIN: "Administração",
};

const users = adminUsersResponseSchema.transform((body) => body.users);
const catalog = overviewResponseSchema.transform((body) => body.data);

type Feedback = { readonly kind: "success" | "error"; readonly message: string };

type Dialog =
  | { readonly kind: "form"; readonly user: AdminUserDto | null }
  | { readonly kind: "password" | "mfa" | "deactivate" | "delete"; readonly user: AdminUserDto };

function userUrl(user: AdminUserDto): string {
  return `/api/v1/admin/users/${encodeURIComponent(user.id)}`;
}

/** Administração › Equipe e convites: who works here, their profiles and council, and the invitations. */
export function TeamSection() {
  const team = useAdminQuery("/api/v1/admin/users", users, "Não foi possível carregar a equipe.");
  const clinic = useAdminQuery(
    "/api/v1/admin/overview",
    catalog,
    "Não foi possível carregar os consultórios e especialidades.",
  );
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [invitationsKey, setInvitationsKey] = useState(0);
  const roomsById = new Map((clinic.data?.rooms ?? []).map((room) => [room.id, room]));

  function succeed(message: string): void {
    setDialog(null);
    setFeedback({ kind: "success", message });
    team.reload();
  }

  async function setActive(user: AdminUserDto, isActive: boolean): Promise<string | null> {
    setTogglingId(user.id);
    setFeedback(null);
    const result = await adminRequest(
      userUrl(user),
      adminUserMutationResponseSchema,
      "Não foi possível alterar o status do usuário.",
      { method: "PATCH", body: { isActive } },
    );
    setTogglingId(null);
    if (!result.ok) return result.message;
    succeed(`Usuário ${result.data.user.fullName} ${isActive ? "ativado" : "desativado"}.`);
    return null;
  }

  function rowActions(user: AdminUserDto): ActionMenuItem[] {
    const items: ActionMenuItem[] = [
      {
        label: "Redefinir senha",
        icon: <KeyIcon />,
        onSelect: () => setDialog({ kind: "password", user }),
      },
    ];
    if (user.mfaEnabled) {
      items.push({
        label: "Redefinir verificação em duas etapas",
        icon: <ShieldCheckIcon />,
        onSelect: () => setDialog({ kind: "mfa", user }),
      });
    }
    items.push(
      user.isActive
        ? {
            label: "Desativar",
            icon: <XCircleIcon />,
            disabled: togglingId === user.id,
            onSelect: () => setDialog({ kind: "deactivate", user }),
          }
        : {
            label: "Ativar",
            icon: <CheckCircleIcon />,
            disabled: togglingId === user.id,
            onSelect: () => {
              void setActive(user, true).then((failure) => {
                if (failure !== null) setFeedback({ kind: "error", message: failure });
              });
            },
          },
      { label: "Excluir", danger: true, onSelect: () => setDialog({ kind: "delete", user }) },
    );
    return items;
  }

  return (
    <>
      <Panel
        title="Equipe"
        actions={
          <Button
            size="sm"
            variant="primary"
            icon={<UserPlusIcon />}
            onClick={() => {
              setFeedback(null);
              setDialog({ kind: "form", user: null });
            }}
          >
            Novo usuário
          </Button>
        }
      >
        <div className="flex flex-col gap-3">
          {team.error === null ? null : <InlineAlert tone="error">{team.error}</InlineAlert>}
          {feedback === null ? null : (
            <InlineAlert tone={feedback.kind === "success" ? "success" : "error"}>
              {feedback.message}
            </InlineAlert>
          )}
          <div className={TABLE_CONTAINER}>
            <table className={TABLE}>
              <caption className="sr-only">Equipe da clínica</caption>
              <thead className={TABLE_HEAD}>
                <tr>
                  <th scope="col" className={TABLE_HEAD_CELL}>
                    Nome
                  </th>
                  <th scope="col" className={TABLE_HEAD_CELL}>
                    Perfis
                  </th>
                  <th scope="col" className={TABLE_HEAD_CELL}>
                    Registro
                  </th>
                  <th scope="col" className={TABLE_HEAD_CELL}>
                    Consultório padrão
                  </th>
                  <th scope="col" className={TABLE_HEAD_CELL}>
                    Status
                  </th>
                  <th scope="col" className={TABLE_HEAD_CELL}>
                    <span className="sr-only">Ações</span>
                  </th>
                </tr>
              </thead>
              <tbody className={TABLE_BODY}>
                {team.data === null ? (
                  <tr>
                    <td colSpan={6} className={TABLE_MESSAGE_CELL}>
                      {team.isLoading ? <LoadingState label="Carregando equipe" rows={4} /> : null}
                    </td>
                  </tr>
                ) : team.data.length === 0 ? (
                  <tr>
                    <td colSpan={6} className={`${TABLE_MESSAGE_CELL} text-neutral-600`}>
                      Nenhum usuário cadastrado.
                    </td>
                  </tr>
                ) : (
                  team.data.map((user) => {
                    const professional = user.professional;
                    const room =
                      professional === null || professional.defaultRoomId === null
                        ? undefined
                        : roomsById.get(professional.defaultRoomId);
                    return (
                      <tr key={user.id} className={TABLE_ROW}>
                        <th scope="row" className={`${TABLE_LEAD_CELL} font-normal`}>
                          <span className="block font-medium text-neutral-900">
                            {user.fullName}
                          </span>
                          <span className="block text-xs break-all text-neutral-600">
                            {user.email}
                          </span>
                        </th>
                        <td data-label="Perfis" className={`${TABLE_CELL} text-neutral-800`}>
                          {user.roles.map((role) => ROLE_LABELS[role]).join(", ")}
                        </td>
                        <td data-label="Registro" className={`${TABLE_CELL} whitespace-nowrap`}>
                          {professional === null ? (
                            <span className="text-neutral-500">—</span>
                          ) : (
                            <span className="inline-flex flex-col items-start gap-0.5 @max-2xl:items-end">
                              <TagBadge
                                tone={professional.councilType === "CRP" ? "psychology" : "neutral"}
                              >
                                {professional.councilType} {professional.councilNumber}-
                                {professional.councilUf}
                              </TagBadge>
                              {professional.rqe === null || professional.rqe.length === 0 ? null : (
                                <span className="text-xs text-neutral-600 tabular-nums">
                                  RQE {professional.rqe}
                                </span>
                              )}
                            </span>
                          )}
                        </td>
                        <td
                          data-label="Consultório padrão"
                          className={`${TABLE_CELL} text-neutral-700`}
                        >
                          {room === undefined ? "—" : `${room.code} · ${room.namePt}`}
                        </td>
                        <td data-label="Status" className={TABLE_CELL}>
                          <ActiveBadge active={user.isActive} />
                        </td>
                        <td className={`${TABLE_CELL} @max-2xl:justify-end @2xl:py-1.5`}>
                          <span className="flex items-center justify-end gap-1">
                            <Button
                              size="sm"
                              aria-label={`Editar usuário ${user.fullName}`}
                              onClick={() => {
                                setFeedback(null);
                                setDialog({ kind: "form", user });
                              }}
                            >
                              Editar
                            </Button>
                            <ActionMenu
                              label={`Mais ações para ${user.fullName}`}
                              items={rowActions(user)}
                            />
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      </Panel>

      <PendingInvitationsPanel refreshKey={invitationsKey} />

      {dialog?.kind === "form" ? (
        <UserFormDialog
          user={dialog.user}
          rooms={clinic.data?.rooms ?? []}
          specialties={clinic.data?.specialties ?? []}
          onClose={() => setDialog(null)}
          onSaved={(message) => {
            succeed(message);
            setInvitationsKey((key) => key + 1);
          }}
        />
      ) : null}
      {dialog?.kind === "password" ? (
        <ResetPasswordDialog user={dialog.user} onClose={() => setDialog(null)} onDone={succeed} />
      ) : null}
      {dialog?.kind === "mfa" ? (
        <ResetMfaDialog user={dialog.user} onClose={() => setDialog(null)} onDone={succeed} />
      ) : null}
      {dialog?.kind === "deactivate" ? (
        <ConfirmActionDialog
          title={`Desativar ${dialog.user.fullName}?`}
          confirmLabel="Desativar"
          onConfirm={() => setActive(dialog.user, false)}
          onClose={() => setDialog(null)}
        >
          <p>
            A pessoa perde o acesso à clínica na hora. O histórico fica guardado e você pode
            ativá-la de novo.
          </p>
        </ConfirmActionDialog>
      ) : null}
      {dialog?.kind === "delete" ? (
        <DeleteRecordDialog
          title="Excluir usuário"
          url={userUrl(dialog.user)}
          failureMessage="Não foi possível excluir o usuário."
          inUseMessage="Este usuário tem histórico clínico ou operacional vinculado e não pode ser excluído. Desative a conta para revogar o acesso."
          deactivateLabel={dialog.user.isActive ? "Desativar agora" : null}
          onDeleted={() => succeed(`Usuário ${dialog.user.fullName} excluído permanentemente.`)}
          onDeactivated={() => succeed(`Usuário ${dialog.user.fullName} desativado.`)}
          onClose={() => setDialog(null)}
        >
          Excluir permanentemente o usuário{" "}
          <strong className="text-neutral-900">{dialog.user.fullName}</strong> ({dialog.user.email}
          )?
        </DeleteRecordDialog>
      ) : null}
    </>
  );
}
