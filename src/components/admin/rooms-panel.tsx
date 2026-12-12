"use client";

import { useState } from "react";
import { ActionMenu } from "@/components/ui/action-menu";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { Form } from "@/components/ui/form";
import type { FormErrors } from "@/components/ui/form";
import { CheckCircleIcon, PlusIcon, XCircleIcon } from "@/components/ui/icons";
import { InlineAlert } from "@/components/ui/inline-alert";
import { LoadingState } from "@/components/ui/loading-state";
import { Panel } from "@/components/ui/panel";
import { ActiveBadge, TagBadge } from "./admin-badges";
import { ConfirmActionDialog, DeleteRecordDialog } from "./admin-confirm-dialogs";
import { roomMutationResponseSchema, type RoomDto } from "./admin-dtos";
import { adminRequest } from "./admin-request";

const ROOM_TYPE_LABELS: Readonly<Record<RoomDto["roomType"], string>> = {
  GENERAL: "Consultório geral",
  ULTRASOUND: "Ultrassonografia",
  PSYCHOLOGY: "Psicologia",
  PROCEDURE: "Procedimentos",
};

const NAME_TOO_SHORT = "Informe o nome do consultório (mínimo de 2 caracteres).";

type Feedback = { readonly kind: "success" | "error"; readonly message: string };

type Confirmation =
  | { readonly kind: "deactivate"; readonly room: RoomDto }
  | { readonly kind: "delete"; readonly room: RoomDto };

function roomUrl(room: RoomDto): string {
  return `/api/v1/admin/rooms/${encodeURIComponent(room.id)}`;
}

function roomName(room: RoomDto): string {
  return `${room.code} (${room.namePt})`;
}

/** Why a save failed: the server's message and, for a 422, its per-field messages. */
interface SaveFailure {
  readonly message: string;
  readonly fieldErrors: FormErrors;
}

interface RoomFormProps {
  readonly title: string;
  readonly initialName: string;
  /** Saves; resolves with why it failed, or null when it worked. */
  readonly onSubmit: (name: string, description: string) => Promise<SaveFailure | null>;
  readonly onCancel: () => void;
}

/** Name and optional description of a room, for creating one or renaming it. */
function RoomForm({ title, initialName, onSubmit, onCancel }: RoomFormProps) {
  const [name, setName] = useState(initialName);
  const [description, setDescription] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FormErrors>({});

  async function submit(): Promise<void> {
    if (saving) return;
    setError(null);
    if (name.trim().length < 2) {
      setFieldErrors({ name: NAME_TOO_SHORT });
      return;
    }
    setFieldErrors({});
    setSaving(true);
    const failure = await onSubmit(name.trim(), description.trim());
    setSaving(false);
    if (failure !== null) {
      setError(failure.message);
      setFieldErrors(failure.fieldErrors);
    }
  }

  return (
    <Form
      aria-label={title}
      errors={fieldErrors}
      error={error}
      onSubmit={submit}
      className="flex flex-col gap-4 rounded-lg border border-primary-600 bg-neutral-50 p-4"
    >
      <h3 className="text-sm font-semibold text-neutral-900">{title}</h3>
      <Field label="Nome" name="name" required>
        {(control) => (
          <input
            {...control}
            type="text"
            minLength={2}
            maxLength={120}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Ex.: Consultório 04 - Ginecologia"
          />
        )}
      </Field>
      <Field label="Descrição (opcional)" name="description">
        {(control) => (
          <input
            {...control}
            type="text"
            maxLength={300}
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            placeholder="Ex.: Sala equipada para consultas ambulatoriais"
          />
        )}
      </Field>
      <div className="flex justify-end gap-2">
        <Button size="sm" disabled={saving} onClick={onCancel}>
          Cancelar
        </Button>
        <Button type="submit" size="sm" variant="primary" loading={saving}>
          Salvar
        </Button>
      </div>
    </Form>
  );
}

export interface RoomsPanelProps {
  readonly rooms: readonly RoomDto[] | null;
  /** Reloads the clinic catalog after a change. */
  readonly onChanged: () => void;
}

/** Consultórios: create, rename, activate or deactivate, and delete rooms without history. */
export function RoomsPanel({ rooms, onChanged }: RoomsPanelProps) {
  const [isCreating, setIsCreating] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);

  async function save(
    url: string,
    method: "POST" | "PATCH",
    name: string,
    description: string,
    verb: string,
  ): Promise<SaveFailure | null> {
    const result = await adminRequest(
      url,
      roomMutationResponseSchema,
      "Não foi possível salvar o consultório.",
      { method, body: { name, description: description.length > 0 ? description : undefined } },
    );
    if (!result.ok) return { message: result.message, fieldErrors: result.fieldErrors };
    setIsCreating(false);
    setEditingId(null);
    setFeedback({ kind: "success", message: `Consultório ${roomName(result.data.data)} ${verb}.` });
    onChanged();
    return null;
  }

  async function setActive(room: RoomDto, isActive: boolean): Promise<string | null> {
    setTogglingId(room.id);
    setFeedback(null);
    const result = await adminRequest(
      roomUrl(room),
      roomMutationResponseSchema,
      "Não foi possível alterar o status do consultório.",
      { method: "PATCH", body: { isActive } },
    );
    setTogglingId(null);
    if (!result.ok) return result.message;
    setFeedback({
      kind: "success",
      message: `Consultório ${roomName(result.data.data)} ${isActive ? "ativado" : "inativado"}.`,
    });
    onChanged();
    return null;
  }

  return (
    <Panel
      title="Consultórios"
      actions={
        <Button
          size="sm"
          icon={<PlusIcon />}
          disabled={isCreating}
          onClick={() => {
            setIsCreating(true);
            setEditingId(null);
            setFeedback(null);
          }}
        >
          Novo consultório
        </Button>
      }
    >
      <div className="flex flex-col gap-3">
        {feedback === null ? null : (
          <InlineAlert tone={feedback.kind === "success" ? "success" : "error"}>
            {feedback.message}
          </InlineAlert>
        )}
        {isCreating ? (
          <RoomForm
            title="Novo consultório"
            initialName=""
            onSubmit={(name, description) =>
              save("/api/v1/admin/overview", "POST", name, description, "cadastrado com sucesso")
            }
            onCancel={() => setIsCreating(false)}
          />
        ) : null}
        {rooms === null ? (
          <LoadingState label="Carregando consultórios" rows={3} />
        ) : rooms.length === 0 ? (
          <EmptyState
            title="Nenhum consultório cadastrado"
            description="Cadastre as salas onde a clínica atende para distribuir a fila."
          />
        ) : (
          <ul className="divide-y divide-neutral-100">
            {rooms.map((room) =>
              editingId === room.id ? (
                <li key={room.id} className="py-2">
                  <RoomForm
                    title={`Editar consultório ${room.code}`}
                    initialName={room.namePt}
                    onSubmit={(name, description) =>
                      save(roomUrl(room), "PATCH", name, description, "atualizado com sucesso")
                    }
                    onCancel={() => setEditingId(null)}
                  />
                </li>
              ) : (
                <li key={room.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-neutral-900">
                      <TagBadge>{room.code}</TagBadge>
                      <span className="min-w-0 break-words">{room.namePt}</span>
                    </p>
                    <p className="mt-0.5 text-xs text-neutral-600">
                      {ROOM_TYPE_LABELS[room.roomType]}
                    </p>
                  </div>
                  <ActiveBadge active={room.isActive} />
                  <div className="flex items-center gap-1">
                    <Button
                      size="sm"
                      aria-label={`Editar consultório ${room.namePt}`}
                      onClick={() => {
                        setEditingId(room.id);
                        setIsCreating(false);
                        setFeedback(null);
                      }}
                    >
                      Editar
                    </Button>
                    <ActionMenu
                      label={`Mais ações para o consultório ${room.namePt}`}
                      items={[
                        room.isActive
                          ? {
                              label: "Inativar",
                              icon: <XCircleIcon />,
                              disabled: togglingId === room.id,
                              onSelect: () => setConfirmation({ kind: "deactivate", room }),
                            }
                          : {
                              label: "Ativar",
                              icon: <CheckCircleIcon />,
                              disabled: togglingId === room.id,
                              onSelect: () => {
                                void setActive(room, true).then((failure) => {
                                  if (failure !== null)
                                    setFeedback({ kind: "error", message: failure });
                                });
                              },
                            },
                        {
                          label: "Excluir",
                          danger: true,
                          onSelect: () => setConfirmation({ kind: "delete", room }),
                        },
                      ]}
                    />
                  </div>
                </li>
              ),
            )}
          </ul>
        )}
      </div>

      {confirmation?.kind === "deactivate" ? (
        <ConfirmActionDialog
          title={`Inativar o consultório ${confirmation.room.code}?`}
          confirmLabel="Inativar"
          onConfirm={() => setActive(confirmation.room, false)}
          onClose={() => setConfirmation(null)}
        >
          <p>
            <strong className="text-neutral-900">{roomName(confirmation.room)}</strong> deixa de
            receber pacientes da fila. O histórico fica guardado e você pode ativá-lo de novo.
          </p>
        </ConfirmActionDialog>
      ) : null}
      {confirmation?.kind === "delete" ? (
        <DeleteRecordDialog
          title="Excluir consultório"
          url={roomUrl(confirmation.room)}
          failureMessage="Não foi possível excluir o consultório."
          inUseMessage="Este consultório já tem agendamentos, atendimentos ou profissionais vinculados e não pode ser excluído. Inative-o para deixar de usá-lo."
          deactivateLabel={confirmation.room.isActive ? "Inativar em vez de excluir" : null}
          onDeleted={() => {
            setFeedback({
              kind: "success",
              message: `Consultório ${roomName(confirmation.room)} excluído permanentemente.`,
            });
            setConfirmation(null);
            onChanged();
          }}
          onDeactivated={() => {
            setFeedback({
              kind: "success",
              message: `Consultório ${roomName(confirmation.room)} inativado.`,
            });
            setConfirmation(null);
            onChanged();
          }}
          onClose={() => setConfirmation(null)}
        >
          Excluir permanentemente o consultório{" "}
          <strong className="text-neutral-900">{roomName(confirmation.room)}</strong>?
        </DeleteRecordDialog>
      ) : null}
    </Panel>
  );
}
