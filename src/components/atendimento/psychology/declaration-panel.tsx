"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useActiveClinicName } from "@/components/layout/active-clinic";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { DocumentIcon, PrinterIcon } from "@/components/ui/icons";
import { InlineAlert } from "@/components/ui/inline-alert";
import { Panel } from "@/components/ui/panel";
import { apiFetch } from "@/lib/client/api-fetch";
import { attendanceDeclarationText } from "@/lib/client/patient-messages";
import {
  createdDocumentResponseSchema,
  documentsListResponseSchema,
  extractApiErrorMessage,
  formatDateOnlyPtBr,
  formatDateTimeBahia,
  getTodayBahiaIsoDate,
} from "./workspace-model";
import type { ClinicalDocumentDto, FeedbackBanner } from "./workspace-model";

export interface PsychologyDeclarationPanelProps {
  readonly encounterId: string;
  readonly patientId: string;
  readonly patientDisplayName: string;
}

/** "Declaração psicológica (PDF)" (Resolução CFP nº 06/2019) and the ones issued in the encounter. */
export function PsychologyDeclarationPanel({
  encounterId,
  patientId,
  patientDisplayName,
}: PsychologyDeclarationPanelProps) {
  const clinicName = useActiveClinicName();
  const [documents, setDocuments] = useState<readonly ClinicalDocumentDto[]>([]);
  /** One key per declaration being written: a repeated request replays it (review I1). */
  const [issuanceKey, setIssuanceKey] = useState(() => crypto.randomUUID());
  const [declarationTitle, setDeclarationTitle] = useState("Declaração Psicológica");
  const [declarationPurpose, setDeclarationPurpose] = useState("");
  const [declarationAttendanceDate, setDeclarationAttendanceDate] = useState<string>(() =>
    getTodayBahiaIsoDate(),
  );
  const [declarationStartTime, setDeclarationStartTime] = useState("");
  const [declarationEndTime, setDeclarationEndTime] = useState("");
  const [declarationBody, setDeclarationBody] = useState("");
  const [declarationObservations, setDeclarationObservations] = useState("");
  const [isIssuingDocument, setIsIssuingDocument] = useState(false);
  const [documentFeedback, setDocumentFeedback] = useState<FeedbackBanner | null>(null);

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const response = await apiFetch(
          `/api/v1/documents?encounterId=${encodeURIComponent(encounterId)}`,
          {
            method: "GET",
            credentials: "same-origin",
            cache: "no-store",
          },
        );
        if (!response.ok) {
          return;
        }
        const parsed = documentsListResponseSchema.safeParse(
          await response.json().catch(() => null),
        );
        if (active && parsed.success) {
          setDocuments(parsed.data.data);
        }
      } catch {
        // The issued list is a convenience: the form works without it.
      }
    })();
    return () => {
      active = false;
    };
  }, [encounterId]);

  function handlePrefillDeclarationTemplate(): void {
    const effectiveDateIso =
      declarationAttendanceDate.trim().length > 0
        ? declarationAttendanceDate.trim()
        : getTodayBahiaIsoDate();
    const dateFormatted = formatDateOnlyPtBr(effectiveDateIso);
    const timeRange = { start: declarationStartTime, end: declarationEndTime };

    setDeclarationTitle("Declaração Psicológica de Comparecimento");
    setDeclarationAttendanceDate(effectiveDateIso);
    if (declarationPurpose.trim().length === 0) {
      setDeclarationPurpose("Comprovação de comparecimento a atendimento psicológico");
    }
    setDeclarationBody(
      attendanceDeclarationText(clinicName, patientDisplayName, dateFormatted, timeRange),
    );
  }

  async function handleIssueDeclaration(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (isIssuingDocument) {
      return;
    }

    const trimmedBody = declarationBody.trim();
    if (trimmedBody.length === 0) {
      setDocumentFeedback({
        kind: "error",
        message: "Informe o texto da Declaração Psicológica antes de emitir o PDF.",
      });
      return;
    }

    setIsIssuingDocument(true);
    setDocumentFeedback(null);

    try {
      const response = await apiFetch("/api/v1/documents", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          idempotencyKey: issuanceKey,
          encounterId: encounterId,
          patientId: patientId,
          documentType: "PSYCHOLOGY_DECLARATION",
          title: declarationTitle.trim().length > 0 ? declarationTitle.trim() : undefined,
          purpose: declarationPurpose.trim().length > 0 ? declarationPurpose.trim() : undefined,
          attendanceDate:
            declarationAttendanceDate.trim().length > 0
              ? declarationAttendanceDate.trim()
              : undefined,
          startTime:
            declarationStartTime.trim().length > 0 ? declarationStartTime.trim() : undefined,
          endTime: declarationEndTime.trim().length > 0 ? declarationEndTime.trim() : undefined,
          body: trimmedBody,
          observations:
            declarationObservations.trim().length > 0 ? declarationObservations.trim() : undefined,
          releasedForReception: false,
        }),
      });

      const responseJson: unknown = await response.json();
      if (!response.ok) {
        setDocumentFeedback({
          kind: "error",
          message: extractApiErrorMessage(
            responseJson,
            "Não foi possível emitir a Declaração Psicológica.",
          ),
        });
        return;
      }

      const parsed = createdDocumentResponseSchema.parse(responseJson);
      setDocuments((prev) => [parsed.data, ...prev]);
      setIssuanceKey(crypto.randomUUID());
      setDeclarationPurpose("");
      setDeclarationStartTime("");
      setDeclarationEndTime("");
      setDeclarationBody("");
      setDeclarationObservations("");
      setDocumentFeedback({
        kind: "success",
        message: `Declaração Psicológica emitida (código ${parsed.data.verificationCode}). Clique em "Abrir PDF" para visualizar ou imprimir.`,
      });
    } catch {
      setDocumentFeedback({
        kind: "error",
        message: "Erro de comunicação ao emitir a Declaração Psicológica.",
      });
    } finally {
      setIsIssuingDocument(false);
    }
  }

  return (
    <Panel
      title="Declaração psicológica (PDF)"
      actions={
        <Button variant="ghost" size="sm" onClick={handlePrefillDeclarationTemplate}>
          Usar modelo
        </Button>
      }
    >
      <p className="text-sm text-neutral-600">
        Resolução CFP nº 06/2019 • Nunca liberada à recepção.
      </p>

      {documentFeedback !== null && (
        <div className="mt-3">
          <InlineAlert tone={documentFeedback.kind}>{documentFeedback.message}</InlineAlert>
        </div>
      )}

      <form
        onSubmit={(event) => {
          void handleIssueDeclaration(event);
        }}
        className="mt-3 space-y-3"
      >
        <Field label="Título do documento">
          {(control) => (
            <input
              {...control}
              name="declarationTitle"
              type="text"
              value={declarationTitle}
              onChange={(e) => setDeclarationTitle(e.target.value)}
            />
          )}
        </Field>

        <Field label="Finalidade">
          {(control) => (
            <input
              {...control}
              name="declarationPurpose"
              type="text"
              maxLength={300}
              value={declarationPurpose}
              onChange={(e) => setDeclarationPurpose(e.target.value)}
              placeholder="Ex.: comprovação de comparecimento junto ao empregador"
            />
          )}
        </Field>

        <Field label="Data do atendimento">
          {(control) => (
            <input
              {...control}
              name="declarationAttendanceDate"
              type="date"
              value={declarationAttendanceDate}
              onChange={(e) => setDeclarationAttendanceDate(e.target.value)}
            />
          )}
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field label="Horário de início">
            {(control) => (
              <input
                {...control}
                name="declarationStartTime"
                type="time"
                value={declarationStartTime}
                onChange={(e) => setDeclarationStartTime(e.target.value)}
              />
            )}
          </Field>
          <Field label="Horário de término">
            {(control) => (
              <input
                {...control}
                name="declarationEndTime"
                type="time"
                value={declarationEndTime}
                onChange={(e) => setDeclarationEndTime(e.target.value)}
              />
            )}
          </Field>
        </div>

        <Field
          label="Conteúdo da declaração (obrigatório)"
          error={declarationBody.trim().length === 0 ? "Informe o texto da declaração." : undefined}
        >
          {(control) => (
            <textarea
              {...control}
              name="declarationBody"
              rows={5}
              required
              value={declarationBody}
              onChange={(e) => setDeclarationBody(e.target.value)}
              placeholder="Redija a declaração psicológica conforme a Resolução CFP nº 06/2019"
            />
          )}
        </Field>

        <Field label="Observações (opcional)">
          {(control) => (
            <input
              {...control}
              name="declarationObservations"
              type="text"
              value={declarationObservations}
              onChange={(e) => setDeclarationObservations(e.target.value)}
              placeholder="Ex.: sem registro de diagnóstico ou CID"
            />
          )}
        </Field>

        <div className="flex justify-end">
          <Button
            type="submit"
            variant="primary"
            icon={<DocumentIcon />}
            loading={isIssuingDocument}
          >
            Emitir declaração
          </Button>
        </div>
      </form>

      {documents.length > 0 && (
        <div className="mt-4 border-t border-neutral-200 pt-3">
          <h3 className="text-sm font-semibold text-neutral-900">Emitidas neste atendimento</h3>
          <ul className="mt-2 divide-y divide-neutral-200">
            {documents.map((doc) => (
              <li key={doc.id} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium text-neutral-900">
                    {doc.payload.title ?? "Declaração psicológica"}
                  </p>
                  <p className="text-xs tabular-nums text-neutral-600">
                    <span className="font-mono">{doc.verificationCode}</span> •{" "}
                    {formatDateTimeBahia(doc.issuedAt)}
                  </p>
                </div>
                <a
                  href={`/api/v1/documents/${doc.id}/pdf`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-8 shrink-0 items-center gap-2 rounded-md border border-neutral-300 bg-white px-3 text-sm font-medium text-neutral-800 hover:bg-neutral-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-600 pointer-coarse:min-h-11"
                >
                  <PrinterIcon />
                  Abrir PDF
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Panel>
  );
}
