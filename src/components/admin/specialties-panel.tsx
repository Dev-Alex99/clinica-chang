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
import { DEFAULT_MEDICAL_FORM_KEY } from "@/lib/clinical/specialty-form-key";
import { ActiveBadge, TagBadge } from "./admin-badges";
import { ConfirmActionDialog, DeleteRecordDialog } from "./admin-confirm-dialogs";
import { adminRequest } from "./admin-request";
import { formatSpecialtyFollowUp, specialtyMutationResponseSchema } from "./specialty-dto";
import type { SpecialtyDto } from "./specialty-dto";
import { SpecialtyEditForm } from "./specialty-edit-form";
import { formatSpecialtyForm, SpecialtyFormFields } from "./specialty-form-fields";
import type { SpecialtyRecordDomain } from "./specialty-form-fields";

const RECORD_DOMAIN_LABELS: Readonly<Record<SpecialtyRecordDomain, string>> = {
  MEDICAL: "Médico (CRM)",
  PSYCHOLOGY: "Psicológico (CRP)",
};

type Feedback = { readonly kind: "success" | "error"; readonly message: string };

type Confirmation =
  | { readonly kind: "deactivate"; readonly specialty: SpecialtyDto }
  | { readonly kind: "delete"; readonly specialty: SpecialtyDto };

function specialtyUrl(specialty: SpecialtyDto): string {
  return `/api/v1/admin/specialties/${encodeURIComponent(specialty.id)}`;
}

/** "Nova especialidade": name, duration, record type and clinical form. */
function CreateSpecialtyForm({
  onCreated,
  onCancel,
}: {
  readonly onCreated: (created: SpecialtyDto) => void;
  readonly onCancel: () => void;
}) {
  const [name, setName] = useState("");
  const [duration, setDuration] = useState("30");
  const [recordDomain, setRecordDomain] = useState<SpecialtyRecordDomain>("MEDICAL");
  const [formKey, setFormKey] = useState(DEFAULT_MEDICAL_FORM_KEY);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FormErrors>({});

  async function submit(): Promise<void> {
    if (saving) return;
    const trimmedName = name.trim();
    const minutes = Number.parseInt(duration, 10);
    const errors: Record<string, string> = {};
    if (trimmedName.length < 2) {
      errors.name = "Informe o nome da especialidade (mínimo de 2 caracteres).";
    }
    if (!Number.isInteger(minutes) || minutes < 5 || minutes > 240) {
      errors.defaultDurationMinutes = "A duração padrão deve estar entre 5 e 240 minutos.";
    }
    setError(null);
    setFieldErrors(errors);
    if (Object.keys(errors).length > 0) return;
    setSaving(true);
    const result = await adminRequest(
      "/api/v1/admin/specialties",
      specialtyMutationResponseSchema,
      "Não foi possível cadastrar a especialidade.",
      {
        method: "POST",
        body: {
          name: trimmedName,
          defaultDurationMinutes: minutes,
          recordDomain,
          requiresCouncilType: recordDomain === "PSYCHOLOGY" ? "CRP" : "CRM",
          formKey: recordDomain === "MEDICAL" ? formKey : undefined,
        },
      },
    );
    setSaving(false);
    if (result.ok) {
      onCreated(result.data.data);
    } else {
      setError(result.message);
      setFieldErrors(result.fieldErrors);
    }
  }

  return (
    <Form
      aria-label="Nova especialidade"
      errors={fieldErrors}
      error={error}
      onSubmit={submit}
      className="flex flex-col gap-4 rounded-lg border border-primary-600 bg-neutral-50 p-4"
    >
      <h3 className="text-sm font-semibold text-neutral-900">Nova especialidade</h3>
      <Field label="Nome" name="name" required>
        {(control) => (
          <input
            {...control}
            type="text"
            minLength={2}
            maxLength={120}
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Ex.: Cardiologia"
          />
        )}
      </Field>
      <SpecialtyFormFields
        duration={duration}
        onDurationChange={setDuration}
        recordDomain={recordDomain}
        onRecordDomainChange={setRecordDomain}
        formKey={formKey}
        onFormKeyChange={setFormKey}
      />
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

export interface SpecialtiesPanelProps {
  readonly specialties: readonly SpecialtyDto[] | null;
  /** Reloads the clinic catalog after a change. */
  readonly onChanged: () => void;
}

/** Especialidades: create, edit, activate or deactivate, and delete those without history. */
export function SpecialtiesPanel({ specialties, onChanged }: SpecialtiesPanelProps) {
  const [isCreating, setIsCreating] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);

  function succeed(message: string): void {
    setFeedback({ kind: "success", message });
    onChanged();
  }

  async function setActive(specialty: SpecialtyDto, isActive: boolean): Promise<string | null> {
    setTogglingId(specialty.id);
    setFeedback(null);
    const result = await adminRequest(
      specialtyUrl(specialty),
      specialtyMutationResponseSchema,
      "Não foi possível alterar o status da especialidade.",
      { method: "PATCH", body: { isActive } },
    );
    setTogglingId(null);
    if (!result.ok) return result.message;
    succeed(`Especialidade ${result.data.data.namePt} ${isActive ? "ativada" : "inativada"}.`);
    return null;
  }

  return (
    <Panel
      title="Especialidades"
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
          Nova especialidade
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
          <CreateSpecialtyForm
            onCreated={(created) => {
              setIsCreating(false);
              succeed(`Especialidade ${created.namePt} cadastrada com sucesso.`);
            }}
            onCancel={() => setIsCreating(false)}
          />
        ) : null}
        {specialties === null ? (
          <LoadingState label="Carregando especialidades" rows={3} />
        ) : specialties.length === 0 ? (
          <EmptyState
            title="Nenhuma especialidade cadastrada"
            description="Cadastre as especialidades para agendar consultas e vincular profissionais."
          />
        ) : (
          <ul className="divide-y divide-neutral-100">
            {specialties.map((spec) =>
              editingId === spec.id ? (
                <li key={spec.id} className="py-2">
                  <SpecialtyEditForm
                    spec={spec}
                    onCancel={() => setEditingId(null)}
                    onSaved={(updated) => {
                      setEditingId(null);
                      succeed(`Especialidade ${updated.namePt} atualizada com sucesso.`);
                    }}
                  />
                </li>
              ) : (
                <li key={spec.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-neutral-900">
                      <span className="min-w-0 break-words">{spec.namePt}</span>
                      <TagBadge
                        tone={spec.recordDomain === "PSYCHOLOGY" ? "psychology" : "neutral"}
                      >
                        {RECORD_DOMAIN_LABELS[spec.recordDomain]}
                      </TagBadge>
                    </p>
                    <p className="mt-0.5 text-xs text-neutral-600 tabular-nums">
                      Duração padrão: {spec.defaultDurationMin} min{formatSpecialtyForm(spec)}
                      {formatSpecialtyFollowUp(spec)}
                    </p>
                  </div>
                  <ActiveBadge active={spec.isActive} feminine />
                  <div className="flex items-center gap-1">
                    <Button
                      size="sm"
                      aria-label={`Editar especialidade ${spec.namePt}`}
                      onClick={() => {
                        setEditingId(spec.id);
                        setIsCreating(false);
                        setFeedback(null);
                      }}
                    >
                      Editar
                    </Button>
                    <ActionMenu
                      label={`Mais ações para a especialidade ${spec.namePt}`}
                      items={[
                        spec.isActive
                          ? {
                              label: "Inativar",
                              icon: <XCircleIcon />,
                              disabled: togglingId === spec.id,
                              onSelect: () =>
                                setConfirmation({ kind: "deactivate", specialty: spec }),
                            }
                          : {
                              label: "Ativar",
                              icon: <CheckCircleIcon />,
                              disabled: togglingId === spec.id,
                              onSelect: () => {
                                void setActive(spec, true).then((failure) => {
                                  if (failure !== null)
                                    setFeedback({ kind: "error", message: failure });
                                });
                              },
                            },
                        {
                          label: "Excluir",
                          danger: true,
                          onSelect: () => setConfirmation({ kind: "delete", specialty: spec }),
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
          title={`Inativar ${confirmation.specialty.namePt}?`}
          confirmLabel="Inativar"
          onConfirm={() => setActive(confirmation.specialty, false)}
          onClose={() => setConfirmation(null)}
        >
          <p>
            A especialidade deixa de aparecer no agendamento. O histórico fica guardado e você pode
            ativá-la de novo.
          </p>
        </ConfirmActionDialog>
      ) : null}
      {confirmation?.kind === "delete" ? (
        <DeleteRecordDialog
          title="Excluir especialidade"
          url={specialtyUrl(confirmation.specialty)}
          failureMessage="Não foi possível excluir a especialidade."
          inUseMessage="Esta especialidade já tem agendamentos, atendimentos, prontuários ou profissionais vinculados e não pode ser excluída. Inative-a para deixar de usá-la."
          deactivateLabel={confirmation.specialty.isActive ? "Inativar em vez de excluir" : null}
          onDeleted={() => {
            setConfirmation(null);
            succeed(`Especialidade ${confirmation.specialty.namePt} excluída permanentemente.`);
          }}
          onDeactivated={() => {
            setConfirmation(null);
            succeed(`Especialidade ${confirmation.specialty.namePt} inativada.`);
          }}
          onClose={() => setConfirmation(null)}
        >
          Excluir permanentemente a especialidade{" "}
          <strong className="text-neutral-900">{confirmation.specialty.namePt}</strong>?
        </DeleteRecordDialog>
      ) : null}
    </Panel>
  );
}
