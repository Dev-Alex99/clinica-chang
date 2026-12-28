"use client";

import { useEffect, useState } from "react";
import { Button, ButtonLink } from "@/components/ui/button";
import { DialogFrame } from "@/components/ui/dialog-frame";
import { Field } from "@/components/ui/field";
import { Form, type FormErrors } from "@/components/ui/form";
import { DownloadIcon, SearchIcon, ShieldCheckIcon } from "@/components/ui/icons";
import { InlineAlert } from "@/components/ui/inline-alert";
import {
  DATA_SUBJECT_REQUEST_STATUSES,
  DATA_SUBJECT_REQUEST_STATUS_LABELS_PT,
  DATA_SUBJECT_RIGHT_LABELS_PT,
  DATA_SUBJECT_RIGHT_TYPES,
  isClosedDataSubjectRequestStatus,
  isDataSubjectRequestStatus,
  isDataSubjectRightType,
} from "@/lib/privacy/data-subject-request-kinds";
import type {
  DataSubjectRequestStatus,
  DataSubjectRightType,
} from "@/lib/privacy/data-subject-request-kinds";
import { formatDateTimeBahia } from "./admin-format";
import { adminRequest } from "./admin-request";
import {
  dataSubjectRequestMutationResponseSchema,
  displayPatientName,
  formatCpfMasked,
  formatDateShortBahia,
  patientPickerResponseSchema,
} from "./privacy-request-dtos";
import type { DataSubjectRequestDto, PatientPickerItem } from "./privacy-request-dtos";

const CREATE_FORM_ID = "create-privacy-request-form";
const HANDLE_FORM_ID = "handle-privacy-request-form";

export function CreatePrivacyRequestDialog({
  onClose,
  onCreated,
}: {
  readonly onClose: () => void;
  readonly onCreated: (created: DataSubjectRequestDto) => void;
}) {
  const [searchQuery, setSearchQuery] = useState("");
  const [patientsList, setPatientsList] = useState<readonly PatientPickerItem[]>([]);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [selectedPatient, setSelectedPatient] = useState<PatientPickerItem | null>(null);
  const [rightType, setRightType] = useState<DataSubjectRightType>("CONFIRMATION_ACCESS");
  const [verificationMethod, setVerificationMethod] = useState("");
  const [requestNotes, setRequestNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FormErrors>({});

  useEffect(() => {
    const trimmed = searchQuery.trim();
    if (trimmed.length < 2) {
      setPatientsList([]);
      setSearchError(null);
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => {
      setSearching(true);
      setSearchError(null);
      const params = new URLSearchParams({ q: trimmed, limit: "10" });
      void adminRequest(
        `/api/v1/patients?${params.toString()}`,
        patientPickerResponseSchema,
        "Não foi possível buscar pacientes.",
        { signal: controller.signal },
      ).then(
        (result) => {
          if (result.ok) {
            setPatientsList(result.data.data);
          } else {
            setSearchError(result.message);
          }
          setSearching(false);
        },
        () => {
          // Aborted by newer query.
        },
      );
    }, 200);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [searchQuery]);

  const handleSubmit = async () => {
    if (selectedPatient === null) {
      setFieldErrors({ patientId: "Selecione o paciente titular da solicitação." });
      setError("Selecione o paciente titular da solicitação.");
      return;
    }
    setSaving(true);
    setError(null);
    setFieldErrors({});
    const result = await adminRequest(
      "/api/v1/admin/privacy-requests",
      dataSubjectRequestMutationResponseSchema,
      "Não foi possível registrar a solicitação.",
      {
        method: "POST",
        body: {
          patientId: selectedPatient.id,
          rightType,
          requestNotes: requestNotes.trim().length > 0 ? requestNotes.trim() : null,
          identityVerificationMethod:
            verificationMethod.trim().length > 0 ? verificationMethod.trim() : null,
        },
      },
    );
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      setFieldErrors(result.fieldErrors);
      return;
    }
    onCreated(result.data.data);
  };

  return (
    <DialogFrame
      title="Registrar solicitação de titular"
      description="O prazo legal de 15 dias (LGPD, Art. 19, II) será calculado automaticamente."
      size="lg"
      busy={saving}
      onClose={onClose}
      actions={
        <>
          <Button variant="secondary" disabled={saving} onClick={onClose}>
            Cancelar
          </Button>
          <Button variant="primary" type="submit" form={CREATE_FORM_ID} loading={saving}>
            Registrar solicitação
          </Button>
        </>
      }
    >
      <Form
        id={CREATE_FORM_ID}
        error={error}
        errors={fieldErrors}
        onSubmit={handleSubmit}
        className="flex flex-col gap-4"
      >
        <div className="flex flex-col gap-2">
          <Field
            label="Paciente titular"
            name="patientSearch"
            required
            hint="Digite pelo menos 2 caracteres do nome ou CPF para selecionar o paciente."
          >
            {(control) => (
              <div className="relative">
                <input
                  {...control}
                  type="search"
                  required={selectedPatient === null}
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="Buscar por nome ou CPF..."
                  data-autofocus
                />
              </div>
            )}
          </Field>

          {selectedPatient !== null ? (
            <div className="flex items-center justify-between gap-2 rounded-md border border-primary-200 bg-primary-50 px-3 py-2 text-sm text-primary-900">
              <div className="min-w-0">
                <span className="font-medium">
                  {selectedPatient.socialName?.trim() || selectedPatient.fullName}
                </span>
                <span className="ml-2 text-xs text-primary-800">
                  {formatCpfMasked(selectedPatient.cpf)}
                </span>
              </div>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setSelectedPatient(null);
                  setSearchQuery("");
                }}
              >
                Trocar
              </Button>
            </div>
          ) : null}

          {searchError !== null ? <InlineAlert tone="error">{searchError}</InlineAlert> : null}

          {selectedPatient === null && searchQuery.trim().length >= 2 ? (
            <div className="rounded-md border border-neutral-200 bg-white">
              {searching ? (
                <p className="flex items-center gap-2 px-3 py-2 text-xs text-neutral-600">
                  <SearchIcon size="sm" />
                  Buscando pacientes...
                </p>
              ) : patientsList.length === 0 ? (
                <p className="px-3 py-2 text-xs text-neutral-600">
                  Nenhum paciente encontrado para &ldquo;{searchQuery.trim()}&rdquo;.
                </p>
              ) : (
                <ul className="max-h-44 divide-y divide-neutral-100 overflow-y-auto">
                  {patientsList.map((patient) => (
                    <li key={patient.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedPatient(patient);
                          setFieldErrors((prev) => {
                            const next = { ...prev };
                            delete next.patientId;
                            return next;
                          });
                        }}
                        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-neutral-50"
                      >
                        <span className="font-medium text-neutral-900">
                          {patient.socialName?.trim() || patient.fullName}
                        </span>
                        <span className="text-xs text-neutral-600 tabular-nums">
                          {formatCpfMasked(patient.cpf)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ) : null}
        </div>

        <Field label="Direito solicitado (LGPD Art. 18)" name="rightType" required>
          {(control) => (
            <select
              {...control}
              value={rightType}
              onChange={(event) => {
                const value = event.target.value;
                if (isDataSubjectRightType(value)) {
                  setRightType(value);
                }
              }}
            >
              {DATA_SUBJECT_RIGHT_TYPES.map((type) => (
                <option key={type} value={type}>
                  {DATA_SUBJECT_RIGHT_LABELS_PT[type]}
                </option>
              ))}
            </select>
          )}
        </Field>

        <Field
          label="Verificação de identidade já realizada (opcional)"
          name="identityVerificationMethod"
          hint="Se a identidade já foi conferida agora (ex.: RG/CNH presencial ou procuração), registre o método. Caso contrário, deixe em branco e confirme depois."
        >
          {(control) => (
            <input
              {...control}
              type="text"
              maxLength={240}
              value={verificationMethod}
              onChange={(event) => setVerificationMethod(event.target.value)}
              placeholder="Ex.: Documento oficial com foto conferido na recepção"
            />
          )}
        </Field>

        <Field
          label="Resumo administrativo da solicitação (opcional)"
          name="requestNotes"
          hint="Evite incluir dados clínicos sensíveis; registre apenas o escopo administrativo do pedido."
        >
          {(control) => (
            <textarea
              {...control}
              rows={3}
              maxLength={2000}
              value={requestNotes}
              onChange={(event) => setRequestNotes(event.target.value)}
              placeholder="Ex.: Titular solicitou declaração completa Art. 19 II e orientação sobre portabilidade."
            />
          )}
        </Field>
      </Form>
    </DialogFrame>
  );
}

export function HandlePrivacyRequestDialog({
  request,
  onClose,
  onUpdated,
}: {
  readonly request: DataSubjectRequestDto;
  readonly onClose: () => void;
  readonly onUpdated: (updated: DataSubjectRequestDto) => void;
}) {
  const closed = isClosedDataSubjectRequestStatus(request.status);
  const [status, setStatus] = useState<DataSubjectRequestStatus>(request.status);
  const [identityVerified, setIdentityVerified] = useState(request.identityVerifiedAt !== null);
  const [verificationMethod, setVerificationMethod] = useState(
    request.identityVerificationMethod ?? "",
  );
  const [requestNotes, setRequestNotes] = useState(request.requestNotes ?? "");
  const [responseSummary, setResponseSummary] = useState(request.responseSummary ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FormErrors>({});

  const patientName = displayPatientName(request);
  const closingSelected = isClosedDataSubjectRequestStatus(status);

  const handleSubmit = async () => {
    setSaving(true);
    setError(null);
    setFieldErrors({});
    const trimmedMethod = verificationMethod.trim();
    const trimmedNotes = requestNotes.trim();
    const trimmedResponse = responseSummary.trim();

    const result = await adminRequest(
      `/api/v1/admin/privacy-requests/${request.id}`,
      dataSubjectRequestMutationResponseSchema,
      "Não foi possível atualizar a solicitação.",
      {
        method: "PATCH",
        body: {
          status,
          identityVerified,
          identityVerificationMethod: identityVerified
            ? trimmedMethod.length > 0
              ? trimmedMethod
              : null
            : null,
          requestNotes: trimmedNotes.length > 0 ? trimmedNotes : null,
          responseSummary: trimmedResponse.length > 0 ? trimmedResponse : null,
        },
      },
    );
    setSaving(false);
    if (!result.ok) {
      setError(result.message);
      setFieldErrors(result.fieldErrors);
      return;
    }
    onUpdated(result.data.data);
  };

  return (
    <DialogFrame
      title={closed ? "Detalhes da solicitação de titular" : "Tratar solicitação de titular"}
      description={`${patientName} · ${formatCpfMasked(request.patientCpf)}`}
      size="lg"
      busy={saving}
      onClose={onClose}
      actions={
        <>
          <ButtonLink
            variant="secondary"
            size="md"
            icon={<DownloadIcon />}
            href={`/api/v1/patients/${request.patientId}/privacy-declaration`}
            target="download"
          >
            Baixar declaração Art. 19 II (PDF)
          </ButtonLink>
          <Button variant="secondary" disabled={saving} onClick={onClose}>
            {closed ? "Fechar" : "Cancelar"}
          </Button>
          {closed ? null : (
            <Button variant="primary" type="submit" form={HANDLE_FORM_ID} loading={saving}>
              Salvar atualização
            </Button>
          )}
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <dl className="grid grid-cols-1 gap-3 rounded-lg border border-neutral-200 bg-neutral-50 p-3 text-sm sm:grid-cols-2">
          <div>
            <dt className="text-xs font-medium text-neutral-600">Direito (LGPD Art. 18)</dt>
            <dd className="mt-0.5 font-medium text-neutral-900">
              {DATA_SUBJECT_RIGHT_LABELS_PT[request.rightType]}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-neutral-600">Prazo legal (15 dias)</dt>
            <dd className="mt-0.5 font-medium text-neutral-900 tabular-nums">
              {formatDateShortBahia(request.dueAt)}
              {request.isOverdue ? " (Vencida)" : request.isDueSoon ? " (Vence em breve)" : ""}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-neutral-600">Registrada em</dt>
            <dd className="mt-0.5 text-neutral-800">
              {formatDateTimeBahia(request.requestedAt)} por {request.createdByName}
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-neutral-600">Identidade</dt>
            <dd className="mt-0.5 text-neutral-800">
              {request.identityVerifiedAt !== null
                ? `Verificada em ${formatDateTimeBahia(request.identityVerifiedAt)}`
                : "Ainda não verificada"}
            </dd>
          </div>
        </dl>

        {closed ? (
          <div className="flex flex-col gap-3 text-sm">
            <InlineAlert tone="info">
              Solicitação encerrada como{" "}
              <strong>{DATA_SUBJECT_REQUEST_STATUS_LABELS_PT[request.status]}</strong> em{" "}
              {request.respondedAt !== null ? formatDateTimeBahia(request.respondedAt) : "—"}
              {request.handledByName !== null ? ` por ${request.handledByName}` : ""}.
            </InlineAlert>
            <div>
              <p className="text-xs font-medium text-neutral-600">Método de verificação</p>
              <p className="mt-0.5 text-neutral-900">
                {request.identityVerificationMethod ?? "Não informado"}
              </p>
            </div>
            {request.requestNotes !== null ? (
              <div>
                <p className="text-xs font-medium text-neutral-600">Resumo administrativo</p>
                <p className="mt-0.5 whitespace-pre-wrap text-neutral-900">
                  {request.requestNotes}
                </p>
              </div>
            ) : null}
            <div>
              <p className="text-xs font-medium text-neutral-600">Resposta registrada</p>
              <p className="mt-0.5 whitespace-pre-wrap text-neutral-900">
                {request.responseSummary ?? "—"}
              </p>
            </div>
          </div>
        ) : (
          <Form
            id={HANDLE_FORM_ID}
            error={error}
            errors={fieldErrors}
            onSubmit={handleSubmit}
            className="flex flex-col gap-4"
          >
            <div className="flex flex-col gap-3 rounded-lg border border-neutral-200 p-3">
              <label className="flex items-start gap-2.5 text-sm font-medium text-neutral-900">
                <input
                  type="checkbox"
                  checked={identityVerified}
                  onChange={(event) => setIdentityVerified(event.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded-md border-neutral-300 text-primary-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600"
                />
                <span className="inline-flex items-center gap-1.5">
                  <ShieldCheckIcon size="sm" />
                  Identidade do titular ou representante legal verificada
                </span>
              </label>

              {identityVerified ? (
                <Field
                  label="Método de verificação de identidade"
                  name="identityVerificationMethod"
                  required
                  hint="Ex.: RG/CNH conferido presencialmente na recepção, procuração autenticada."
                >
                  {(control) => (
                    <input
                      {...control}
                      type="text"
                      maxLength={240}
                      value={verificationMethod}
                      onChange={(event) => setVerificationMethod(event.target.value)}
                      placeholder="Informe o documento ou meio de confirmação..."
                    />
                  )}
                </Field>
              ) : null}
            </div>

            <Field label="Status da solicitação" name="status" required>
              {(control) => (
                <select
                  {...control}
                  value={status}
                  onChange={(event) => {
                    const value = event.target.value;
                    if (isDataSubjectRequestStatus(value)) {
                      setStatus(value);
                    }
                  }}
                >
                  {DATA_SUBJECT_REQUEST_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {DATA_SUBJECT_REQUEST_STATUS_LABELS_PT[st]}
                    </option>
                  ))}
                </select>
              )}
            </Field>

            <Field label="Resumo administrativo (opcional)" name="requestNotes">
              {(control) => (
                <textarea
                  {...control}
                  rows={2}
                  maxLength={2000}
                  value={requestNotes}
                  onChange={(event) => setRequestNotes(event.target.value)}
                />
              )}
            </Field>

            <Field
              label="Resumo da resposta ao titular"
              name="responseSummary"
              required={closingSelected}
              hint={
                closingSelected
                  ? "Obrigatório para concluir ou indeferir. Registre o que foi entregue ou o fundamento legal (ex.: guarda de 20 anos do prontuário)."
                  : "Pode ser preenchido agora ou ao finalizar o atendimento da solicitação."
              }
            >
              {(control) => (
                <textarea
                  {...control}
                  rows={4}
                  maxLength={4000}
                  value={responseSummary}
                  onChange={(event) => setResponseSummary(event.target.value)}
                  placeholder="Descreva a resposta fornecida ao titular..."
                />
              )}
            </Field>
          </Form>
        )}
      </div>
    </DialogFrame>
  );
}
