"use client";

import { useId, useState } from "react";
import type { FormEvent } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { DialogFrame } from "@/components/ui/dialog-frame";
import { InlineAlert } from "@/components/ui/inline-alert";
import { councilTypeSchema, type AdminUserDto, type CouncilType, type RoomDto } from "./admin-dtos";
import type { UserRole } from "./admin-dtos";
import { CONTROL_CLASS, LABEL_CLASS, RequiredMark } from "./admin-form-styles";
import { adminRequest } from "./admin-request";
import { memberInvitationMessage } from "./member-invitation-message";
import type { SpecialtyDto } from "./specialty-dto";

const USER_ROLE_OPTIONS: readonly { readonly value: UserRole; readonly label: string }[] = [
  { value: "SECRETARY", label: "Recepção" },
  { value: "DOCTOR", label: "Médico(a)" },
  { value: "PSYCHOLOGIST", label: "Psicólogo(a)" },
  { value: "ADMIN", label: "Administração" },
];

const anyBody = z.unknown();

const userSavedSchema = z.object({ user: z.object({ fullName: z.string() }) });

interface ProfessionalValues {
  readonly councilType: CouncilType;
  readonly councilNumber: string;
  readonly councilUf: string;
  readonly rqe: string;
  readonly signatureTitle: string;
  readonly defaultRoomId: string;
  readonly specialtyIds: readonly string[];
}

function initialProfessional(user: AdminUserDto | null): ProfessionalValues {
  const professional = user?.professional ?? null;
  if (professional !== null) {
    return {
      councilType: professional.councilType,
      councilNumber: professional.councilNumber,
      councilUf: professional.councilUf,
      rqe: professional.rqe ?? "",
      signatureTitle: professional.signatureTitle,
      defaultRoomId: professional.defaultRoomId ?? "",
      specialtyIds: [...professional.specialtyIds],
    };
  }
  const onlyPsychologist =
    user !== null && user.roles.includes("PSYCHOLOGIST") && !user.roles.includes("DOCTOR");
  return {
    councilType: onlyPsychologist ? "CRP" : "CRM",
    councilNumber: "",
    councilUf: "BA",
    rqe: "",
    signatureTitle: "",
    defaultRoomId: "",
    specialtyIds: [],
  };
}

export interface UserFormDialogProps {
  /** The user to edit, or null for "Novo usuário". */
  readonly user: AdminUserDto | null;
  readonly rooms: readonly RoomDto[];
  readonly specialties: readonly SpecialtyDto[];
  readonly onClose: () => void;
  /** Called with the pt-BR confirmation after the server accepted the form. */
  readonly onSaved: (message: string) => void;
}

/** "Novo usuário" (an invitation with a code) or "Editar usuário": profiles and, for clinicians, the council data. */
export function UserFormDialog({
  user,
  rooms,
  specialties,
  onClose,
  onSaved,
}: UserFormDialogProps) {
  const formId = useId();
  const isEdit = user !== null;
  const [fullName, setFullName] = useState(user?.fullName ?? "");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [roles, setRoles] = useState<readonly UserRole[]>(user?.roles ?? ["SECRETARY"]);
  const [professional, setProfessional] = useState(() => initialProfessional(user));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isClinical = roles.includes("DOCTOR") || roles.includes("PSYCHOLOGIST");

  function patchProfessional(change: Partial<ProfessionalValues>): void {
    setProfessional((current) => ({ ...current, ...change }));
  }

  function toggleRole(role: UserRole): void {
    const next = roles.includes(role) ? roles.filter((item) => item !== role) : [...roles, role];
    setRoles(next);
    if (next.includes("PSYCHOLOGIST") && !next.includes("DOCTOR")) {
      patchProfessional({ councilType: "CRP" });
    } else if (next.includes("DOCTOR") && !next.includes("PSYCHOLOGIST")) {
      patchProfessional({ councilType: "CRM" });
    }
  }

  function validationError(): string | null {
    if (fullName.trim().length < 2) return "Informe o nome completo do usuário.";
    if (!isEdit) {
      if (email.trim().length < 3) return "Informe o e-mail de acesso.";
      if (password.length < 10) return "A senha inicial deve ter no mínimo 10 caracteres.";
    }
    if (roles.length === 0) return "Selecione ao menos um perfil de acesso.";
    if (isClinical) {
      if (professional.councilNumber.trim().length === 0) {
        return "Informe o número do conselho profissional (CRM/CRP).";
      }
      if (professional.councilUf.trim().length !== 2) {
        return "Informe a sigla da UF do conselho com 2 letras (ex.: BA).";
      }
    }
    return null;
  }

  function professionalPayload(): Record<string, unknown> {
    if (!isClinical) return {};
    const rqe = professional.rqe.trim();
    const signatureTitle = professional.signatureTitle.trim();
    return {
      councilType: professional.councilType,
      councilNumber: professional.councilNumber.trim(),
      councilUf: professional.councilUf.trim().toUpperCase(),
      ...(isEdit
        ? { rqe: rqe.length > 0 ? rqe : null, signatureTitle }
        : {
            ...(rqe.length > 0 ? { rqe } : {}),
            ...(signatureTitle.length > 0 ? { signatureTitle } : {}),
          }),
      defaultRoomId: professional.defaultRoomId.length > 0 ? professional.defaultRoomId : null,
      specialtyIds: professional.specialtyIds,
    };
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (saving) return;
    const invalid = validationError();
    if (invalid !== null) {
      setError(invalid);
      return;
    }
    setSaving(true);
    setError(null);
    const body = isEdit
      ? { fullName: fullName.trim(), roles, ...professionalPayload() }
      : {
          identifier: email.trim(),
          fullName: fullName.trim(),
          password,
          roles,
          ...professionalPayload(),
        };
    const result = await adminRequest(
      isEdit ? `/api/v1/admin/users/${encodeURIComponent(user.id)}` : "/api/v1/admin/users",
      anyBody,
      isEdit
        ? "Não foi possível atualizar os dados do usuário."
        : "Não foi possível cadastrar o novo usuário.",
      { method: isEdit ? "PATCH" : "POST", body },
    );
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    const saved = userSavedSchema.safeParse(result.data);
    onSaved(
      isEdit
        ? `Dados de ${saved.success ? saved.data.user.fullName : fullName.trim()} atualizados com sucesso.`
        : memberInvitationMessage(result.data),
    );
  }

  return (
    <DialogFrame
      title={isEdit ? "Editar usuário" : "Novo usuário"}
      description={isEdit ? user.email : "A pessoa recebe um código de convite para entrar."}
      onClose={onClose}
      busy={saving}
      dismissOnBackdrop
      size="lg"
      actions={
        <>
          <Button disabled={saving} onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={saving}>
            {isEdit ? "Salvar alterações" : "Cadastrar usuário"}
          </Button>
        </>
      }
    >
      <form
        id={formId}
        onSubmit={(event) => {
          void submit(event);
        }}
        className="flex flex-col gap-4"
      >
        {error === null ? null : <InlineAlert tone="error">{error}</InlineAlert>}
        <div>
          <label htmlFor="newUserFullName" className={LABEL_CLASS}>
            Nome completo
            <RequiredMark />
          </label>
          <input
            id="newUserFullName"
            data-autofocus
            type="text"
            required
            minLength={2}
            maxLength={150}
            value={fullName}
            onChange={(event) => setFullName(event.target.value)}
            placeholder="Ex.: Dra. Maria Oliveira"
            className={CONTROL_CLASS}
          />
        </div>

        {isEdit ? null : (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="newUserEmail" className={LABEL_CLASS}>
                E-mail
                <RequiredMark />
              </label>
              <input
                id="newUserEmail"
                type="email"
                required
                autoComplete="off"
                spellCheck={false}
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                placeholder="seu.email@clinica.com.br"
                className={CONTROL_CLASS}
              />
            </div>
            <div>
              <label htmlFor="newUserPassword" className={LABEL_CLASS}>
                Senha inicial
                <RequiredMark />
              </label>
              <input
                id="newUserPassword"
                type="password"
                required
                minLength={10}
                autoComplete="new-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                placeholder="Mínimo de 10 caracteres"
                className={CONTROL_CLASS}
              />
            </div>
          </div>
        )}

        <fieldset>
          <legend className={LABEL_CLASS}>
            Perfis de acesso
            <RequiredMark />
          </legend>
          <div className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {USER_ROLE_OPTIONS.map((option) => (
              <label
                key={option.value}
                className="flex min-h-10 cursor-pointer items-center gap-2 rounded-md border border-neutral-300 bg-white px-3 text-sm text-neutral-800 has-checked:border-primary-600 has-checked:bg-primary-50 has-focus-visible:outline-2 has-focus-visible:outline-accent-600"
              >
                <input
                  type="checkbox"
                  checked={roles.includes(option.value)}
                  onChange={() => toggleRole(option.value)}
                  className="h-4 w-4 accent-primary-600"
                />
                {option.label}
              </label>
            ))}
          </div>
        </fieldset>

        {isClinical ? (
          <fieldset className="flex flex-col gap-4 rounded-lg border border-neutral-200 bg-neutral-50 p-4">
            <legend className="px-1 text-sm font-semibold text-neutral-900">
              Dados do profissional de saúde
            </legend>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label htmlFor="newUserCouncilType" className={LABEL_CLASS}>
                  Conselho
                  <RequiredMark />
                </label>
                <select
                  id="newUserCouncilType"
                  value={professional.councilType}
                  onChange={(event) => {
                    const parsed = councilTypeSchema.safeParse(event.target.value);
                    if (parsed.success) patchProfessional({ councilType: parsed.data });
                  }}
                  className={CONTROL_CLASS}
                >
                  <option value="CRM">CRM</option>
                  <option value="CRP">CRP</option>
                </select>
              </div>
              <div>
                <label htmlFor="newUserCouncilNumber" className={LABEL_CLASS}>
                  Número
                  <RequiredMark />
                </label>
                <input
                  id="newUserCouncilNumber"
                  type="text"
                  required
                  inputMode="numeric"
                  value={professional.councilNumber}
                  onChange={(event) => patchProfessional({ councilNumber: event.target.value })}
                  className={`${CONTROL_CLASS} tabular-nums`}
                />
              </div>
              <div>
                <label htmlFor="newUserCouncilUf" className={LABEL_CLASS}>
                  UF
                  <RequiredMark />
                </label>
                <input
                  id="newUserCouncilUf"
                  type="text"
                  required
                  minLength={2}
                  maxLength={2}
                  value={professional.councilUf}
                  onChange={(event) =>
                    patchProfessional({ councilUf: event.target.value.toUpperCase() })
                  }
                  className={CONTROL_CLASS}
                />
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="newUserRqe" className={LABEL_CLASS}>
                  RQE (opcional)
                </label>
                <input
                  id="newUserRqe"
                  type="text"
                  value={professional.rqe}
                  onChange={(event) => patchProfessional({ rqe: event.target.value })}
                  className={`${CONTROL_CLASS} tabular-nums`}
                />
              </div>
              <div>
                <label htmlFor="newUserDefaultRoom" className={LABEL_CLASS}>
                  Consultório padrão
                </label>
                <select
                  id="newUserDefaultRoom"
                  value={professional.defaultRoomId}
                  onChange={(event) => patchProfessional({ defaultRoomId: event.target.value })}
                  className={CONTROL_CLASS}
                >
                  <option value="">Sem consultório padrão</option>
                  {rooms.map((room) => (
                    <option key={room.id} value={room.id}>
                      {room.code} · {room.namePt}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div>
              <label htmlFor="newUserSignatureTitle" className={LABEL_CLASS}>
                Título na assinatura (opcional)
              </label>
              <input
                id="newUserSignatureTitle"
                type="text"
                maxLength={120}
                value={professional.signatureTitle}
                onChange={(event) => patchProfessional({ signatureTitle: event.target.value })}
                placeholder="Ex.: Médica ginecologista"
                className={CONTROL_CLASS}
              />
            </div>
            {specialties.length === 0 ? null : (
              <fieldset>
                <legend className={LABEL_CLASS}>Especialidades</legend>
                <div className="mt-1.5 flex flex-wrap gap-2">
                  {specialties.map((spec) => (
                    <label
                      key={spec.id}
                      className="inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-full border border-neutral-300 bg-white px-3 text-sm text-neutral-800 has-checked:border-primary-600 has-checked:bg-primary-50 has-focus-visible:outline-2 has-focus-visible:outline-accent-600"
                    >
                      <input
                        type="checkbox"
                        checked={professional.specialtyIds.includes(spec.id)}
                        onChange={() =>
                          patchProfessional({
                            specialtyIds: professional.specialtyIds.includes(spec.id)
                              ? professional.specialtyIds.filter((id) => id !== spec.id)
                              : [...professional.specialtyIds, spec.id],
                          })
                        }
                        className="h-4 w-4 accent-primary-600"
                      />
                      {spec.namePt}
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
          </fieldset>
        ) : null}
      </form>
    </DialogFrame>
  );
}
