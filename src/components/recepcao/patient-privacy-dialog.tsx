"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { DialogFrame } from "@/components/ui/dialog-frame";
import { Field } from "@/components/ui/field";
import { Form } from "@/components/ui/form";
import { InlineAlert } from "@/components/ui/inline-alert";
import { LoadingState } from "@/components/ui/loading-state";
import { apiFetch } from "@/lib/client/api-fetch";
import {
  OPTIONAL_CONSENT_TITLES,
  PRIVACY_SUBJECT_LABELS,
} from "@/lib/privacy/privacy-consent-texts";
import {
  PRIVACY_DECLARANTS,
  PRIVACY_RECORD_ACTIONS,
  PRIVACY_RECORD_CHANNELS,
  PRIVACY_RECORD_SUBJECTS,
} from "@/lib/privacy/privacy-record-kinds";
import type {
  OptionalConsentSubject,
  PrivacyDeclarant,
  PrivacyRecordAction,
  PrivacyRecordSubject,
} from "@/lib/privacy/privacy-record-kinds";
import { parseApiError } from "./types";

const subjectStateSchema = z.object({
  subject: z.enum(PRIVACY_RECORD_SUBJECTS),
  status: z.enum(["NONE", ...PRIVACY_RECORD_ACTIONS]),
  recordedAt: z.string().nullable(),
  channel: z.enum(PRIVACY_RECORD_CHANNELS).nullable(),
  declarant: z.enum(PRIVACY_DECLARANTS).nullable(),
  textVersion: z.string().nullable(),
});

const privacyResponseSchema = z.object({
  data: z.object({
    currentTextVersion: z.string(),
    subjects: z.array(subjectStateSchema),
  }),
});

type PrivacySummary = z.infer<typeof privacyResponseSchema>["data"];
type SubjectState = z.infer<typeof subjectStateSchema>;

const LOAD_ERROR = "Não foi possível carregar a ciência e os consentimentos do paciente.";
const SAVE_ERROR = "Não foi possível registrar. Verifique a conexão e tente de novo.";

const DECLARANT_LABELS: Readonly<Record<PrivacyDeclarant, string>> = {
  PATIENT: "O paciente",
  GUARDIAN: "O responsável legal",
};

const STATUS_LEADS: Readonly<Record<PrivacyRecordAction, string>> = {
  ACKNOWLEDGED: "Ciência registrada",
  GRANTED: "Autorizado",
  REVOKED: "Revogado",
};

function formatDateTimeBahia(isoString: string): string {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Bahia",
    dateStyle: "short",
    timeStyle: "short",
  }).format(new Date(isoString));
}

/** "Autorizado em 15/12/2026 09:00 · pelo link de pré-cadastro · pelo paciente", or "Sem registro". */
export function describeSubjectState(state: SubjectState, currentTextVersion: string): string {
  if (state.status === "NONE" || state.recordedAt === null) {
    return "Sem registro";
  }
  const parts = [`${STATUS_LEADS[state.status]} em ${formatDateTimeBahia(state.recordedAt)}`];
  if (state.channel !== null) {
    parts.push(state.channel === "RECEPTION" ? "na recepção" : "pelo link de pré-cadastro");
  }
  if (state.declarant !== null) {
    parts.push(state.declarant === "GUARDIAN" ? "pelo responsável" : "pelo paciente");
  }
  if (state.textVersion !== null && state.textVersion !== currentTextVersion) {
    parts.push("versão anterior do texto");
  }
  return parts.join(" · ");
}

function isOptionalConsent(subject: PrivacyRecordSubject): subject is OptionalConsentSubject {
  return subject !== "PRIVACY_NOTICE";
}

interface PatientPrivacyDialogProps {
  readonly patientId: string;
  readonly patientName: string;
  readonly onClose: () => void;
}

/**
 * Recepção › Pacientes › Privacidade: the patient's acknowledgement of the clinic's privacy
 * notice and optional consents. The desk records what the patient (or guardian) declares and
 * revokes a consent; every change is a new record, nothing is edited or deleted.
 */
export function PatientPrivacyDialog({
  patientId,
  patientName,
  onClose,
}: PatientPrivacyDialogProps) {
  const formId = useId();
  const [summary, setSummary] = useState<PrivacySummary | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [declarant, setDeclarant] = useState<PrivacyDeclarant>("PATIENT");
  const [selected, setSelected] = useState<ReadonlySet<PrivacyRecordSubject>>(new Set());
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const url = `/api/v1/patients/${patientId}/privacy`;

  const applyResponse = useCallback((rawBody: unknown): boolean => {
    const parsed = privacyResponseSchema.safeParse(rawBody);
    if (!parsed.success) return false;
    setSummary(parsed.data.data);
    setSelected(new Set());
    return true;
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const response = await apiFetch(url, { credentials: "same-origin", cache: "no-store" });
        const rawBody: unknown = await response.json().catch(() => null);
        if (!active) return;
        if (!response.ok) {
          setLoadError(parseApiError(rawBody, LOAD_ERROR).message);
        } else if (!applyResponse(rawBody)) {
          setLoadError(LOAD_ERROR);
        }
      } catch {
        if (active) setLoadError(LOAD_ERROR);
      }
    })();
    return () => {
      active = false;
    };
  }, [url, applyResponse]);

  async function record(
    events: readonly { subject: PrivacyRecordSubject; action: PrivacyRecordAction }[],
    done: string,
  ): Promise<void> {
    if (isSaving) return;
    setIsSaving(true);
    setSaveError(null);
    setFeedback(null);
    try {
      const response = await apiFetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ declarant, events }),
      });
      const rawBody: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setSaveError(parseApiError(rawBody, SAVE_ERROR).message);
        return;
      }
      if (!applyResponse(rawBody)) {
        setSaveError(SAVE_ERROR);
        return;
      }
      setFeedback(done);
    } catch {
      setSaveError(SAVE_ERROR);
    } finally {
      setIsSaving(false);
    }
  }

  async function handleSubmit(): Promise<void> {
    if (selected.size === 0) {
      setSaveError("Marque ao menos um item para registrar.");
      return;
    }
    const events = PRIVACY_RECORD_SUBJECTS.filter((subject) => selected.has(subject)).map(
      (subject) => ({
        subject,
        action: subject === "PRIVACY_NOTICE" ? ("ACKNOWLEDGED" as const) : ("GRANTED" as const),
      }),
    );
    await record(events, "Registro salvo na ficha do paciente.");
  }

  function toggle(subject: PrivacyRecordSubject, checked: boolean): void {
    setSelected((previous) => {
      const next = new Set(previous);
      if (checked) next.add(subject);
      else next.delete(subject);
      return next;
    });
  }

  const recordable =
    summary === null
      ? []
      : summary.subjects.filter((state) =>
          state.subject === "PRIVACY_NOTICE"
            ? state.status === "NONE" || state.textVersion !== summary.currentTextVersion
            : state.status !== "GRANTED",
        );

  return (
    <DialogFrame
      title="Privacidade (LGPD)"
      description={`Ciência do Aviso de Privacidade e autorizações opcionais de ${patientName}.`}
      size="md"
      busy={isSaving}
      onClose={onClose}
      actions={
        <>
          <Button data-dialog-dismiss onClick={onClose} disabled={isSaving}>
            Fechar
          </Button>
          {recordable.length === 0 ? null : (
            <Button type="submit" form={formId} variant="primary" loading={isSaving}>
              Registrar
            </Button>
          )}
        </>
      }
    >
      {loadError !== null ? (
        <InlineAlert tone="error">{loadError}</InlineAlert>
      ) : summary === null ? (
        <LoadingState label="Carregando os registros de privacidade" rows={3} />
      ) : (
        <Form id={formId} error={saveError} onSubmit={handleSubmit} className="flex flex-col gap-6">
          <dl className="flex flex-col divide-y divide-neutral-100 rounded-lg border border-neutral-200">
            {summary.subjects.map((state) => (
              <div
                key={state.subject}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-0.5 px-3 py-2.5"
              >
                <dt className="col-start-1 text-sm font-medium text-neutral-900">
                  {PRIVACY_SUBJECT_LABELS[state.subject]}
                </dt>
                <dd className="col-start-1 text-sm text-neutral-600">
                  {describeSubjectState(state, summary.currentTextVersion)}
                </dd>
                {isOptionalConsent(state.subject) && state.status === "GRANTED" ? (
                  <dd className="col-start-2 row-span-2 row-start-1">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={isSaving}
                      aria-label={`Revogar ${OPTIONAL_CONSENT_TITLES[state.subject]}`}
                      onClick={() => {
                        void record(
                          [{ subject: state.subject, action: "REVOKED" }],
                          "Revogação registrada. O histórico anterior foi mantido.",
                        );
                      }}
                    >
                      Revogar
                    </Button>
                  </dd>
                ) : null}
              </div>
            ))}
          </dl>

          {feedback === null ? null : <InlineAlert tone="success">{feedback}</InlineAlert>}

          <div className="flex flex-col gap-3">
            <p className="text-sm text-neutral-700">
              Mostre o Aviso de Privacidade ao paciente (impresso ou pelo link da clínica) e
              registre o que ele declarar. As autorizações são opcionais: recusar não impede o
              atendimento.
            </p>
            <Field label="Quem declarou" name="declarant">
              {(control) => (
                <select
                  {...control}
                  value={declarant}
                  onChange={(event) => {
                    const next = PRIVACY_DECLARANTS.find((value) => value === event.target.value);
                    if (next !== undefined) setDeclarant(next);
                  }}
                >
                  {PRIVACY_DECLARANTS.map((value) => (
                    <option key={value} value={value}>
                      {DECLARANT_LABELS[value]}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            {recordable.map((state) => (
              <label
                key={state.subject}
                className="flex items-start gap-3 text-sm font-medium text-neutral-900"
              >
                <input
                  type="checkbox"
                  checked={selected.has(state.subject)}
                  onChange={(event) => toggle(state.subject, event.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-primary-600"
                />
                {isOptionalConsent(state.subject)
                  ? `Autorizou: ${OPTIONAL_CONSENT_TITLES[state.subject]}`
                  : "Declarou ciência do Aviso de Privacidade"}
              </label>
            ))}
          </div>
        </Form>
      )}
    </DialogFrame>
  );
}
