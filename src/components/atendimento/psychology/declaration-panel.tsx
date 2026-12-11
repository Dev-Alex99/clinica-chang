"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useActiveClinicName } from "@/components/layout/active-clinic";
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

/** "Declaração Psicológica (PDF)" (Resolução CFP nº 06/2019) and the ones issued in the encounter. */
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
    <section className="rounded-2xl border border-neutral-200 bg-white p-4 shadow-xs">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-neutral-900">Declaração Psicológica (PDF)</h2>
          <p className="mt-0.5 text-[11px] text-neutral-500">
            Resolução CFP nº 06/2019 • Nunca liberada à recepção.
          </p>
        </div>
        <button
          type="button"
          onClick={handlePrefillDeclarationTemplate}
          className="shrink-0 rounded-lg border border-neutral-200 bg-primary-50 px-2.5 py-1 text-[11px] font-semibold text-primary-700 hover:bg-primary-200/40"
        >
          Usar Modelo
        </button>
      </div>

      {documentFeedback !== null && (
        <div
          role="status"
          className={`mt-2.5 rounded-lg border px-3 py-2 text-xs font-medium ${
            documentFeedback.kind === "success"
              ? "border-success-200 bg-success-50 text-success-900"
              : "border-danger-200 bg-danger-50 text-danger-900"
          }`}
        >
          {documentFeedback.message}
        </div>
      )}

      <form
        onSubmit={(event) => {
          void handleIssueDeclaration(event);
        }}
        className="mt-3 space-y-2.5"
      >
        <div>
          <label
            htmlFor="declarationTitle"
            className="block text-xs font-semibold text-neutral-900"
          >
            Título do Documento
          </label>
          <input
            id="declarationTitle"
            type="text"
            value={declarationTitle}
            onChange={(e) => setDeclarationTitle(e.target.value)}
            className="mt-1 block w-full rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5 text-xs text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent/60"
          />
        </div>

        <div>
          <label
            htmlFor="declarationPurpose"
            className="block text-xs font-semibold text-neutral-900"
          >
            Finalidade
          </label>
          <input
            id="declarationPurpose"
            type="text"
            maxLength={300}
            value={declarationPurpose}
            onChange={(e) => setDeclarationPurpose(e.target.value)}
            placeholder="Ex.: Comprovação de comparecimento junto ao empregador"
            className="mt-1 block w-full rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5 text-xs text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent/60"
          />
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <div>
            <label
              htmlFor="declarationAttendanceDate"
              className="block text-[11px] font-semibold text-neutral-900"
            >
              Data do atendimento
            </label>
            <input
              id="declarationAttendanceDate"
              type="date"
              value={declarationAttendanceDate}
              onChange={(e) => setDeclarationAttendanceDate(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-neutral-300 bg-white px-2 py-1.5 text-xs tabular-nums text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent/60"
            />
          </div>
          <div>
            <label
              htmlFor="declarationStartTime"
              className="block text-[11px] font-semibold text-neutral-900"
            >
              Horário início
            </label>
            <input
              id="declarationStartTime"
              type="time"
              value={declarationStartTime}
              onChange={(e) => setDeclarationStartTime(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-neutral-300 bg-white px-2 py-1.5 text-xs tabular-nums text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent/60"
            />
          </div>
          <div>
            <label
              htmlFor="declarationEndTime"
              className="block text-[11px] font-semibold text-neutral-900"
            >
              Horário término
            </label>
            <input
              id="declarationEndTime"
              type="time"
              value={declarationEndTime}
              onChange={(e) => setDeclarationEndTime(e.target.value)}
              className="mt-1 block w-full rounded-lg border border-neutral-300 bg-white px-2 py-1.5 text-xs tabular-nums text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent/60"
            />
          </div>
        </div>

        <div>
          <label htmlFor="declarationBody" className="block text-xs font-semibold text-neutral-900">
            Conteúdo da Declaração <span className="text-danger-600">*</span>
          </label>
          <textarea
            id="declarationBody"
            rows={4}
            required
            value={declarationBody}
            onChange={(e) => setDeclarationBody(e.target.value)}
            placeholder="Redija a declaração psicológica conforme Resolução CFP nº 06/2019..."
            className="mt-1 block w-full rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5 text-xs text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent/60"
          />
        </div>

        <div>
          <label
            htmlFor="declarationObservations"
            className="block text-xs font-semibold text-neutral-900"
          >
            Observações (opcional)
          </label>
          <input
            id="declarationObservations"
            type="text"
            value={declarationObservations}
            onChange={(e) => setDeclarationObservations(e.target.value)}
            placeholder="Ex.: Sem registro de diagnóstico ou CID"
            className="mt-1 block w-full rounded-lg border border-neutral-300 bg-white px-2.5 py-1.5 text-xs text-neutral-900 focus:border-primary-600 focus:outline-none focus:ring-2 focus:ring-accent/60"
          />
        </div>

        <button
          type="submit"
          disabled={isIssuingDocument}
          className="inline-flex min-h-9 w-full items-center justify-center rounded-lg bg-primary-600 px-3.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-primary-700 disabled:opacity-60"
        >
          {isIssuingDocument ? "Emitindo PDF..." : "Emitir Declaração Psicológica"}
        </button>
      </form>

      {/* Issued Documents List */}
      {documents.length > 0 && (
        <div className="mt-4 border-t border-neutral-100 pt-3">
          <h3 className="text-[11px] font-bold uppercase tracking-wide text-neutral-500">
            Emitidas neste Atendimento
          </h3>
          <ul className="mt-2 space-y-2">
            {documents.map((doc) => (
              <li
                key={doc.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-neutral-200 bg-neutral-50 px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-neutral-900">
                    {doc.payload.title ?? "Declaração Psicológica"}
                  </p>
                  <p className="mt-0.5 font-mono text-[11px] text-primary-700">
                    {doc.verificationCode}
                  </p>
                  <p className="text-[11px] tabular-nums text-neutral-500">
                    {formatDateTimeBahia(doc.issuedAt)}
                  </p>
                </div>
                <a
                  href={`/api/v1/documents/${doc.id}/pdf`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex shrink-0 items-center rounded-lg bg-primary-600 px-2.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-primary-700"
                >
                  Abrir PDF
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
