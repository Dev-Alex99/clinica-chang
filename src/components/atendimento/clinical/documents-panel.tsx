"use client";

import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import type { ClinicalDocumentType } from "@/db/schema/enums";
import type { SpecialtyPayload } from "@/lib/clinical/clinical-schemas";
import { extractApiErrorMessage, formatDateTimeBahia } from "./types";
import type { ClinicalDocumentDto } from "./types";

type MedicalDocumentType = Exclude<ClinicalDocumentType, "PSYCHOLOGY_DECLARATION">;

interface DocumentsPanelProps {
  readonly encounterId: string;
  readonly patientId: string;
  readonly primaryCid10Code: string | null;
  readonly specialtyPayload: SpecialtyPayload;
  readonly onCountChange?: (count: number) => void;
}

const MEDICAL_DOC_OPTIONS: readonly {
  readonly value: MedicalDocumentType;
  readonly label: string;
  readonly defaultTitle: string;
  readonly bodyPlaceholder: string;
}[] = [
  {
    value: "PRESCRIPTION",
    label: "Receituário Médico",
    defaultTitle: "Receituário Médico",
    bodyPlaceholder:
      "1) Dipirona 500mg — Tomar 1 comprimido via oral de 6/6h em caso de dor ou febre.\n2) ...",
  },
  {
    value: "MEDICAL_CERTIFICATE",
    label: "Atestado Médico",
    defaultTitle: "Atestado Médico",
    bodyPlaceholder:
      "Atesto para os devidos fins que o(a) paciente acima identificado(a) esteve sob meus cuidados médicos nesta data, necessitando de afastamento de suas atividades.",
  },
  {
    value: "REFERRAL",
    label: "Encaminhamento",
    defaultTitle: "Guia de Encaminhamento Médico",
    bodyPlaceholder:
      "Encaminho o(a) paciente para avaliação especializada devido ao quadro clínico descrito...",
  },
  {
    value: "EXAM_REQUEST",
    label: "Solicitação de Exames",
    defaultTitle: "Solicitação de Exames Complementares",
    bodyPlaceholder: "Solicito:\n- Hemograma completo\n- Glicemia de jejum\n- TSH e T4 livre",
  },
  {
    value: "ULTRASOUND_REPORT",
    label: "Laudo de Ultrassonografia",
    defaultTitle: "Laudo de Ultrassonografia",
    bodyPlaceholder: "Técnica, achados ultrassonográficos e impressão diagnóstica...",
  },
];

const DOC_TYPE_LABELS: Readonly<Record<ClinicalDocumentType, string>> = {
  PRESCRIPTION: "Receituário Médico",
  MEDICAL_CERTIFICATE: "Atestado Médico",
  REFERRAL: "Encaminhamento",
  EXAM_REQUEST: "Solicitação de Exames",
  ULTRASOUND_REPORT: "Laudo de Ultrassonografia",
  PSYCHOLOGY_DECLARATION: "Declaração Psicológica",
};

export function DocumentsPanel({
  encounterId,
  patientId,
  primaryCid10Code,
  specialtyPayload,
  onCountChange,
}: DocumentsPanelProps) {
  const [documents, setDocuments] = useState<readonly ClinicalDocumentDto[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const [documentType, setDocumentType] = useState<MedicalDocumentType>("PRESCRIPTION");
  const [title, setTitle] = useState("Receituário Médico");
  const [body, setBody] = useState("");
  const [releasedForReception, setReleasedForReception] = useState(true);
  const [daysOff, setDaysOff] = useState("1");
  const [includeCid10, setIncludeCid10] = useState(false);
  const [cid10Code, setCid10Code] = useState(primaryCid10Code ?? "");
  const [targetSpecialty, setTargetSpecialty] = useState("");
  const [destination, setDestination] = useState("");

  useEffect(() => {
    if (primaryCid10Code !== null && cid10Code.trim().length === 0) {
      setCid10Code(primaryCid10Code);
    }
  }, [primaryCid10Code, cid10Code]);

  const loadDocuments = useCallback(async (): Promise<void> => {
    setIsLoading(true);
    try {
      const response = await fetch(
        `/api/v1/documents?encounterId=${encodeURIComponent(encounterId)}`,
        {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
        },
      );
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setErrorMessage(
          extractApiErrorMessage(json, "Não foi possível carregar os documentos emitidos."),
        );
        return;
      }
      if (
        typeof json === "object" &&
        json !== null &&
        "data" in json &&
        Array.isArray(json.data)
      ) {
        const list = json.data as readonly ClinicalDocumentDto[];
        setDocuments(list);
        onCountChange?.(list.length);
      }
    } catch {
      setErrorMessage("Erro de comunicação ao listar documentos clínicos.");
    } finally {
      setIsLoading(false);
    }
  }, [encounterId, onCountChange]);

  useEffect(() => {
    void loadDocuments();
  }, [loadDocuments]);

  function handleSelectType(nextType: MedicalDocumentType): void {
    setDocumentType(nextType);
    const meta = MEDICAL_DOC_OPTIONS.find((opt) => opt.value === nextType);
    if (meta !== undefined) {
      setTitle(meta.defaultTitle);
    }
    setErrorMessage(null);
    setSuccessMessage(null);
  }

  function handlePrefillFromUltrasound(): void {
    if (specialtyPayload.specialty !== "ULTRASSONOGRAFIA") {
      return;
    }
    setDocumentType("ULTRASOUND_REPORT");
    setTitle(specialtyPayload.examType || "Laudo de Ultrassonografia");

    const lines: string[] = [];
    if (specialtyPayload.clinicalIndication) {
      lines.push(`Indicação Clínica: ${specialtyPayload.clinicalIndication}`);
    }
    if (specialtyPayload.equipment || specialtyPayload.probe) {
      const tech = [specialtyPayload.equipment, specialtyPayload.probe]
        .filter((v): v is string => v !== null && v !== undefined && v.trim().length > 0)
        .join(" • ");
      if (tech.length > 0) {
        lines.push(`Técnica / Equipamento: ${tech}`);
      }
    }
    if (specialtyPayload.findingsByRegion.length > 0) {
      lines.push("\nACHADOS:");
      for (const item of specialtyPayload.findingsByRegion) {
        lines.push(`- ${item.region}: ${item.description}`);
      }
    }
    if (specialtyPayload.conclusion) {
      lines.push(`\nCONCLUSÃO:\n${specialtyPayload.conclusion}`);
    }
    if (specialtyPayload.recommendations) {
      lines.push(`\nRECOMENDAÇÕES:\n${specialtyPayload.recommendations}`);
    }

    setBody(lines.join("\n"));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    const trimmedBody = body.trim();
    if (trimmedBody.length === 0) {
      setErrorMessage("Informe o conteúdo do documento clínico.");
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);
    setSuccessMessage(null);

    try {
      const payload: Record<string, unknown> = {
        encounterId,
        patientId,
        documentType,
        body: trimmedBody,
        releasedForReception,
      };

      const trimmedTitle = title.trim();
      if (trimmedTitle.length > 0) {
        payload.title = trimmedTitle;
      }

      if (documentType === "MEDICAL_CERTIFICATE") {
        const parsedDays = Number.parseInt(daysOff, 10);
        if (Number.isFinite(parsedDays) && parsedDays >= 1) {
          payload.daysOff = parsedDays;
        }
        payload.includeCid10 = includeCid10;
        const trimmedCid = cid10Code.trim().toUpperCase();
        if (includeCid10 && trimmedCid.length > 0) {
          payload.cid10Code = trimmedCid;
        }
      }

      if (documentType === "REFERRAL") {
        if (targetSpecialty.trim().length > 0) {
          payload.targetSpecialty = targetSpecialty.trim();
        }
        if (destination.trim().length > 0) {
          payload.destination = destination.trim();
        }
      }

      if (documentType === "ULTRASOUND_REPORT" && specialtyPayload.specialty === "ULTRASSONOGRAFIA") {
        if (specialtyPayload.examType.trim().length > 0) {
          payload.examTitle = specialtyPayload.examType.trim();
        }
        if (specialtyPayload.conclusion) {
          payload.impression = specialtyPayload.conclusion;
        }
      }

      const response = await fetch("/api/v1/documents", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });

      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setErrorMessage(extractApiErrorMessage(json, "Não foi possível emitir o documento."));
        return;
      }

      setBody("");
      setSuccessMessage("Documento emitido com sucesso e disponível para abertura em PDF.");
      await loadDocuments();
    } catch {
      setErrorMessage("Erro de comunicação ao emitir documento clínico.");
    } finally {
      setIsSubmitting(false);
    }
  }

  const currentOption = MEDICAL_DOC_OPTIONS.find((opt) => opt.value === documentType);

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      {/* Issue Document Form */}
      <section className="rounded-2xl border border-[#C3E7EC] bg-white p-5 shadow-2xs lg:col-span-7">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2 border-b border-[#E6F6F8] pb-3">
          <div>
            <h3 className="text-base font-bold text-[#263547]">
              Emitir Documento Clínico (PDF)
            </h3>
            <p className="text-xs text-[#263547]/70">
              Gera PDF timbrado da Clínica Chang com código de verificação e SHA-256.
            </p>
          </div>
          {specialtyPayload.specialty === "ULTRASSONOGRAFIA" && (
            <button
              type="button"
              onClick={handlePrefillFromUltrasound}
              className="rounded-lg border border-[#9ED8DF] bg-[#E6F6F8] px-3 py-1.5 text-xs font-semibold text-[#1E7A84] hover:bg-[#9ED8DF]/40"
            >
              Importar Laudo USG
            </button>
          )}
        </div>

        {errorMessage !== null && (
          <div
            role="alert"
            className="mb-3 rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-800"
          >
            {errorMessage}
          </div>
        )}

        {successMessage !== null && (
          <div
            role="status"
            className="mb-3 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-900"
          >
            {successMessage}
          </div>
        )}

        <form
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
          className="space-y-4"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="doc-type"
                className="mb-1 block text-xs font-semibold text-[#263547]"
              >
                Tipo de Documento
              </label>
              <select
                id="doc-type"
                value={documentType}
                onChange={(event) => {
                  handleSelectType(event.target.value as MedicalDocumentType);
                }}
                className="w-full rounded-lg border border-[#C3E7EC] bg-white px-3 py-2 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
              >
                {MEDICAL_DOC_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="doc-title"
                className="mb-1 block text-xs font-semibold text-[#263547]"
              >
                Título no Cabeçalho
              </label>
              <input
                id="doc-title"
                type="text"
                value={title}
                onChange={(event) => {
                  setTitle(event.target.value);
                }}
                placeholder="Título do documento"
                className="w-full rounded-lg border border-[#C3E7EC] px-3 py-2 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
              />
            </div>
          </div>

          {documentType === "MEDICAL_CERTIFICATE" && (
            <div className="grid gap-3 rounded-xl border border-[#E6F6F8] bg-[#F4FAFB] p-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#263547]">
                  Dias de Afastamento
                </label>
                <input
                  type="number"
                  min={1}
                  max={365}
                  value={daysOff}
                  onChange={(event) => {
                    setDaysOff(event.target.value);
                  }}
                  className="w-full rounded-lg border border-[#C3E7EC] bg-white px-3 py-1.5 text-sm text-[#263547]"
                />
              </div>

              <div className="flex items-end">
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#263547]">
                  <input
                    type="checkbox"
                    checked={includeCid10}
                    onChange={(event) => {
                      setIncludeCid10(event.target.checked);
                    }}
                    className="h-4 w-4 accent-[#1E7A84]"
                  />
                  <span>Incluir CID-10 (com autorização do paciente)</span>
                </label>
              </div>

              {includeCid10 && (
                <div>
                  <label className="mb-1 block text-xs font-semibold text-[#263547]">
                    Código CID-10
                  </label>
                  <input
                    type="text"
                    value={cid10Code}
                    onChange={(event) => {
                      setCid10Code(event.target.value.toUpperCase());
                    }}
                    placeholder="Ex.: J06.9"
                    className="w-full rounded-lg border border-[#C3E7EC] bg-white px-3 py-1.5 text-sm uppercase text-[#263547]"
                  />
                </div>
              )}
            </div>
          )}

          {documentType === "REFERRAL" && (
            <div className="grid gap-3 rounded-xl border border-[#E6F6F8] bg-[#F4FAFB] p-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#263547]">
                  Especialidade de Destino
                </label>
                <input
                  type="text"
                  value={targetSpecialty}
                  onChange={(event) => {
                    setTargetSpecialty(event.target.value);
                  }}
                  placeholder="Ex.: Cardiologia"
                  className="w-full rounded-lg border border-[#C3E7EC] bg-white px-3 py-1.5 text-sm text-[#263547]"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-semibold text-[#263547]">
                  Serviço / Instituição de Destino
                </label>
                <input
                  type="text"
                  value={destination}
                  onChange={(event) => {
                    setDestination(event.target.value);
                  }}
                  placeholder="Ex.: Ambulatório de Especialidades"
                  className="w-full rounded-lg border border-[#C3E7EC] bg-white px-3 py-1.5 text-sm text-[#263547]"
                />
              </div>
            </div>
          )}

          <div>
            <label
              htmlFor="doc-body"
              className="mb-1 block text-xs font-semibold text-[#263547]"
            >
              Conteúdo do Documento *
            </label>
            <textarea
              id="doc-body"
              rows={7}
              required
              value={body}
              onChange={(event) => {
                setBody(event.target.value);
              }}
              placeholder={currentOption?.bodyPlaceholder ?? "Digite o conteúdo do documento..."}
              className="w-full rounded-xl border border-[#C3E7EC] px-3 py-2.5 text-sm text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
            />
          </div>

          <label className="flex items-center gap-2.5 rounded-xl border border-[#C3E7EC] bg-[#E6F6F8]/60 px-3.5 py-2.5 text-xs font-semibold text-[#263547]">
            <input
              type="checkbox"
              checked={releasedForReception}
              onChange={(event) => {
                setReleasedForReception(event.target.checked);
              }}
              className="h-4 w-4 accent-[#1E7A84]"
            />
            <span>Liberar para entrega / impressão na recepção</span>
          </label>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={isSubmitting}
              className="rounded-xl bg-[#263547] px-5 py-2.5 text-sm font-semibold text-white shadow-xs transition-colors hover:bg-[#1B2735] disabled:opacity-60"
            >
              {isSubmitting ? "Emitindo PDF..." : "Emitir Documento"}
            </button>
          </div>
        </form>
      </section>

      {/* Issued Documents List */}
      <section className="rounded-2xl border border-[#C3E7EC] bg-white p-5 shadow-2xs lg:col-span-5">
        <h3 className="mb-3 border-b border-[#E6F6F8] pb-3 text-base font-bold text-[#263547]">
          Documentos Emitidos ({documents.length})
        </h3>

        {isLoading ? (
          <p className="text-xs text-[#263547]/65">Carregando documentos...</p>
        ) : documents.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#C3E7EC] bg-[#F4FAFB] p-6 text-center text-xs text-[#263547]/70">
            Nenhum documento emitido neste atendimento até o momento.
          </div>
        ) : (
          <ul className="space-y-3">
            {documents.map((doc) => (
              <li
                key={doc.id}
                className="rounded-xl border border-[#C3E7EC] bg-[#F4FAFB]/60 p-3.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <span className="inline-flex rounded-full border border-[#9ED8DF] bg-[#E6F6F8] px-2.5 py-0.5 text-[11px] font-semibold text-[#1E7A84]">
                      {DOC_TYPE_LABELS[doc.documentType]}
                    </span>
                    <p className="mt-1 truncate text-sm font-bold text-[#263547]">
                      {doc.payload.title ?? DOC_TYPE_LABELS[doc.documentType]}
                    </p>
                    <p className="mt-0.5 text-[11px] text-slate-600">
                      Emitido em {formatDateTimeBahia(doc.issuedAt)}
                    </p>
                    <p className="mt-0.5 font-mono text-[11px] text-slate-500">
                      Código: {doc.verificationCode}
                    </p>
                    <p className="mt-1 text-[11px] font-medium text-[#263547]/80">
                      {doc.releasedForReception
                        ? "Liberado para recepção"
                        : "Uso restrito ao consultório"}
                    </p>
                  </div>

                  <a
                    href={`/api/v1/documents/${doc.id}/pdf`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="shrink-0 rounded-lg bg-[#1E7A84] px-3 py-2 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-[#17626A]"
                  >
                    Abrir PDF
                  </a>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
