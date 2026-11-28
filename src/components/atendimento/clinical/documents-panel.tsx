"use client";

import { useCallback, useEffect, useState } from "react";
import type { FormEvent } from "react";
import type { ClinicalDocumentType } from "@/db/schema/enums";
import type { SpecialtyPayload } from "@/lib/clinical/clinical-schemas";
import { extractApiErrorMessage, formatDateTimeBahia } from "./types";
import type { ClinicalDocumentDto, PrescriptionItemDto } from "./types";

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
  readonly bodyLabel: string;
  readonly bodyPlaceholder: string;
}[] = [
  {
    value: "PRESCRIPTION",
    label: "Receituário Médico",
    defaultTitle: "Receituário Médico",
    bodyLabel: "Orientações Gerais (opcional com itens)",
    bodyPlaceholder:
      "Orientações adicionais de uso, hidratação, sinais de alarme ou prescrição livre...",
  },
  {
    value: "EXAM_REQUEST",
    label: "Solicitação de Exames",
    defaultTitle: "Solicitação de Exames Complementares",
    bodyLabel: "Indicação Clínica (opcional com exames)",
    bodyPlaceholder: "Hipótese diagnóstica ou justificativa clínica dos exames solicitados...",
  },
  {
    value: "MEDICAL_CERTIFICATE",
    label: "Atestado Médico",
    defaultTitle: "Atestado Médico",
    bodyLabel: "Texto do Atestado *",
    bodyPlaceholder:
      "Atesto para os devidos fins que o(a) paciente acima identificado(a) esteve sob meus cuidados médicos nesta data, necessitando de afastamento de suas atividades.",
  },
  {
    value: "REFERRAL",
    label: "Encaminhamento",
    defaultTitle: "Guia de Encaminhamento Médico",
    bodyLabel: "Justificativa Clínica *",
    bodyPlaceholder:
      "Encaminho o(a) paciente para avaliação especializada devido ao quadro clínico descrito...",
  },
  {
    value: "ULTRASOUND_REPORT",
    label: "Laudo de Ultrassonografia",
    defaultTitle: "Laudo de Ultrassonografia",
    bodyLabel: "Descrição Complementar (opcional)",
    bodyPlaceholder: "Informações complementares ao laudo, se necessário...",
  },
];

const DOC_TYPE_LABELS: Readonly<Record<ClinicalDocumentType, string>> = {
  PRESCRIPTION: "Receituário",
  MEDICAL_CERTIFICATE: "Atestado",
  REFERRAL: "Encaminhamento",
  EXAM_REQUEST: "Exames",
  ULTRASOUND_REPORT: "Laudo USG",
  PSYCHOLOGY_DECLARATION: "Declaração Psicológica",
};

interface DraftPrescriptionItem {
  readonly medication: string;
  readonly dosage: string;
  readonly route: string;
  readonly frequency: string;
  readonly duration: string;
  readonly quantity: string;
  readonly instructions: string;
}

const EMPTY_PRESCRIPTION_DRAFT: DraftPrescriptionItem = {
  medication: "",
  dosage: "",
  route: "",
  frequency: "",
  duration: "",
  quantity: "",
  instructions: "",
};

function toCleanPrescriptionItem(draft: DraftPrescriptionItem): PrescriptionItemDto {
  const item: {
    medication: string;
    dosage?: string;
    route?: string;
    frequency?: string;
    duration?: string;
    quantity?: string;
    instructions?: string;
  } = {
    medication: draft.medication.trim(),
  };
  if (draft.dosage.trim().length > 0) item.dosage = draft.dosage.trim();
  if (draft.route.trim().length > 0) item.route = draft.route.trim();
  if (draft.frequency.trim().length > 0) item.frequency = draft.frequency.trim();
  if (draft.duration.trim().length > 0) item.duration = draft.duration.trim();
  if (draft.quantity.trim().length > 0) item.quantity = draft.quantity.trim();
  if (draft.instructions.trim().length > 0) item.instructions = draft.instructions.trim();
  return item;
}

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

  // Prescription structured items
  const [prescriptionItems, setPrescriptionItems] = useState<readonly PrescriptionItemDto[]>([]);
  const [medDraft, setMedDraft] = useState<DraftPrescriptionItem>(EMPTY_PRESCRIPTION_DRAFT);

  // Exam request structured list
  const [examsList, setExamsList] = useState<readonly string[]>([]);
  const [examInput, setExamInput] = useState("");

  // Medical certificate fields
  const [startDate, setStartDate] = useState("");
  const [daysOff, setDaysOff] = useState("1");
  const [purpose, setPurpose] = useState("");
  const [includeCid10, setIncludeCid10] = useState(false);
  const [cid10Code, setCid10Code] = useState(primaryCid10Code ?? "");

  // Referral fields
  const [targetSpecialty, setTargetSpecialty] = useState("");
  const [destination, setDestination] = useState("");

  // Ultrasound report structured fields
  const [examTitle, setExamTitle] = useState("");
  const [clinicalIndication, setClinicalIndication] = useState("");
  const [technique, setTechnique] = useState("");
  const [usgFindings, setUsgFindings] = useState<readonly string[]>([]);
  const [usgFindingInput, setUsgFindingInput] = useState("");
  const [impression, setImpression] = useState("");
  const [usgObservations, setUsgObservations] = useState("");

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

  function handleAddPrescriptionItem(): void {
    if (medDraft.medication.trim().length === 0) {
      setErrorMessage("Informe o nome do medicamento antes de adicionar.");
      return;
    }
    setErrorMessage(null);
    setPrescriptionItems((prev) => [...prev, toCleanPrescriptionItem(medDraft)]);
    setMedDraft(EMPTY_PRESCRIPTION_DRAFT);
  }

  function handleRemovePrescriptionItem(index: number): void {
    setPrescriptionItems((prev) => prev.filter((_, idx) => idx !== index));
  }

  function handleAddExam(): void {
    const trimmed = examInput.trim();
    if (trimmed.length === 0) {
      return;
    }
    setExamsList((prev) => [...prev, trimmed]);
    setExamInput("");
  }

  function handleRemoveExam(index: number): void {
    setExamsList((prev) => prev.filter((_, idx) => idx !== index));
  }

  function handleAddUsgFinding(): void {
    const trimmed = usgFindingInput.trim();
    if (trimmed.length === 0) {
      return;
    }
    setUsgFindings((prev) => [...prev, trimmed]);
    setUsgFindingInput("");
  }

  function handleRemoveUsgFinding(index: number): void {
    setUsgFindings((prev) => prev.filter((_, idx) => idx !== index));
  }

  function handlePrefillFromUltrasound(): void {
    if (specialtyPayload.specialty !== "ULTRASSONOGRAFIA") {
      return;
    }
    setDocumentType("ULTRASOUND_REPORT");
    const resolvedTitle = specialtyPayload.examType.trim() || "Laudo de Ultrassonografia";
    setTitle(resolvedTitle);
    setExamTitle(specialtyPayload.examType.trim());
    setClinicalIndication(specialtyPayload.clinicalIndication ?? "");

    const tech = [specialtyPayload.equipment, specialtyPayload.probe]
      .filter((v): v is string => v !== null && v !== undefined && v.trim().length > 0)
      .join(" • ");
    setTechnique(tech);

    const mappedFindings = specialtyPayload.findingsByRegion
      .map((item) => {
        const region = item.region.trim();
        const desc = item.description.trim();
        if (region.length > 0 && desc.length > 0) {
          return `${region}: ${desc}`;
        }
        return desc || region;
      })
      .filter((line) => line.length > 0);
    setUsgFindings(mappedFindings);

    setImpression(specialtyPayload.conclusion ?? "");
    setUsgObservations(specialtyPayload.recommendations ?? "");
    // Keep body clean so conclusion/findings are never duplicated in the rendered PDF
    setBody("");
    setErrorMessage(null);
    setSuccessMessage("Dados do laudo de ultrassonografia importados nos campos estruturados.");
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setErrorMessage(null);
    setSuccessMessage(null);

    const trimmedBody = body.trim();

    // Auto-include any pending medication draft if user clicked Emitir directly
    const effectivePrescriptionItems =
      documentType === "PRESCRIPTION" && medDraft.medication.trim().length > 0
        ? [...prescriptionItems, toCleanPrescriptionItem(medDraft)]
        : prescriptionItems;

    // Auto-include any pending exam input if user clicked Emitir directly
    const effectiveExams =
      documentType === "EXAM_REQUEST" && examInput.trim().length > 0
        ? [...examsList, examInput.trim()]
        : examsList;

    // Auto-include any pending USG finding if user clicked Emitir directly
    const effectiveUsgFindings =
      documentType === "ULTRASOUND_REPORT" && usgFindingInput.trim().length > 0
        ? [...usgFindings, usgFindingInput.trim()]
        : usgFindings;

    const hasStructuredContent =
      (documentType === "PRESCRIPTION" && effectivePrescriptionItems.length > 0) ||
      (documentType === "EXAM_REQUEST" && effectiveExams.length > 0) ||
      (documentType === "ULTRASOUND_REPORT" &&
        (effectiveUsgFindings.length > 0 || impression.trim().length > 0));

    if (trimmedBody.length === 0 && !hasStructuredContent) {
      setErrorMessage("Informe o conteúdo ou adicione ao menos um item estruturado.");
      return;
    }

    if (documentType === "MEDICAL_CERTIFICATE" && includeCid10 && cid10Code.trim().length === 0) {
      setErrorMessage(
        "Informe o código CID-10 quando a inclusão estiver autorizada pelo paciente (Resolução CFM nº 1.658/2002).",
      );
      return;
    }

    setIsSubmitting(true);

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

      if (documentType === "PRESCRIPTION" && effectivePrescriptionItems.length > 0) {
        payload.items = effectivePrescriptionItems;
      }

      if (documentType === "EXAM_REQUEST" && effectiveExams.length > 0) {
        payload.exams = effectiveExams;
      }

      if (documentType === "MEDICAL_CERTIFICATE") {
        const parsedDays = Number.parseInt(daysOff, 10);
        if (Number.isFinite(parsedDays) && parsedDays >= 1) {
          payload.daysOff = parsedDays;
        }
        if (startDate.trim().length > 0) {
          payload.startDate = startDate.trim();
        }
        if (purpose.trim().length > 0) {
          payload.purpose = purpose.trim();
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

      if (documentType === "ULTRASOUND_REPORT") {
        if (examTitle.trim().length > 0) {
          payload.examTitle = examTitle.trim();
        }
        if (clinicalIndication.trim().length > 0) {
          payload.clinicalIndication = clinicalIndication.trim();
        }
        if (technique.trim().length > 0) {
          payload.technique = technique.trim();
        }
        if (effectiveUsgFindings.length > 0) {
          payload.findings = effectiveUsgFindings;
        }
        if (impression.trim().length > 0) {
          payload.impression = impression.trim();
        }
        if (usgObservations.trim().length > 0) {
          payload.observations = usgObservations.trim();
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
      setPrescriptionItems([]);
      setMedDraft(EMPTY_PRESCRIPTION_DRAFT);
      setExamsList([]);
      setExamInput("");
      setStartDate("");
      setPurpose("");
      setIncludeCid10(false);
      setExamTitle("");
      setClinicalIndication("");
      setTechnique("");
      setUsgFindings([]);
      setUsgFindingInput("");
      setImpression("");
      setUsgObservations("");
      setSuccessMessage("Documento emitido com sucesso e disponível em PDF.");
      await loadDocuments();
    } catch {
      setErrorMessage("Erro de comunicação ao emitir documento clínico.");
    } finally {
      setIsSubmitting(false);
    }
  }

  const currentOption = MEDICAL_DOC_OPTIONS.find((opt) => opt.value === documentType);
  const isBodyRequired =
    documentType === "MEDICAL_CERTIFICATE" ||
    documentType === "REFERRAL" ||
    (documentType === "PRESCRIPTION" &&
      prescriptionItems.length === 0 &&
      medDraft.medication.trim().length === 0) ||
    (documentType === "EXAM_REQUEST" &&
      examsList.length === 0 &&
      examInput.trim().length === 0) ||
    (documentType === "ULTRASOUND_REPORT" &&
      usgFindings.length === 0 &&
      usgFindingInput.trim().length === 0 &&
      impression.trim().length === 0);

  return (
    <div className="space-y-4 p-4">
      {/* Issue Document Form */}
      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-bold text-[#263547]">
            Emitir Documento (PDF)
          </h3>
          {specialtyPayload.specialty === "ULTRASSONOGRAFIA" && (
            <button
              type="button"
              onClick={handlePrefillFromUltrasound}
              className="rounded-lg border border-[#9ED8DF] bg-[#E6F6F8] px-2.5 py-1 text-[11px] font-semibold text-[#1E7A84] transition-colors hover:bg-[#9ED8DF]/40"
            >
              Importar Laudo USG
            </button>
          )}
        </div>

        {errorMessage !== null && (
          <div
            role="alert"
            className="mb-3 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-medium text-red-800"
          >
            {errorMessage}
          </div>
        )}

        {successMessage !== null && (
          <div
            role="status"
            className="mb-3 rounded-lg border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-900"
          >
            {successMessage}
          </div>
        )}

        <form
          onSubmit={(event) => {
            void handleSubmit(event);
          }}
          className="space-y-3"
        >
          <div className="grid gap-2.5 sm:grid-cols-2">
            <div>
              <label
                htmlFor="doc-type"
                className="mb-1 block text-[11px] font-semibold text-[#263547]"
              >
                Tipo de Documento
              </label>
              <select
                id="doc-type"
                value={documentType}
                onChange={(event) => {
                  handleSelectType(event.target.value as MedicalDocumentType);
                }}
                className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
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
                className="mb-1 block text-[11px] font-semibold text-[#263547]"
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
                className="w-full rounded-lg border border-[#C3E7EC] px-2.5 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
              />
            </div>
          </div>

          {/* PRESCRIPTION: Structured medication item builder */}
          {documentType === "PRESCRIPTION" && (
            <div className="space-y-2.5 rounded-xl border border-[#C3E7EC] bg-[#F4FAFB] p-3">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wide text-[#1E7A84]">
                  Medicamentos ({prescriptionItems.length})
                </span>
              </div>

              {prescriptionItems.length > 0 && (
                <ul className="space-y-1.5">
                  {prescriptionItems.map((item, index) => (
                    <li
                      key={`${item.medication}-${index}`}
                      className="flex items-start justify-between gap-2 rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-2 text-xs"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-[#263547]">
                          {index + 1}. {item.medication}
                          {item.dosage ? ` — ${item.dosage}` : ""}
                          {item.quantity ? ` (${item.quantity})` : ""}
                        </p>
                        {(item.route || item.frequency || item.duration) && (
                          <p className="mt-0.5 text-[11px] text-slate-600">
                            {[
                              item.route ? `Via: ${item.route}` : null,
                              item.frequency ? `Posologia: ${item.frequency}` : null,
                              item.duration ? `Duração: ${item.duration}` : null,
                            ]
                              .filter((v): v is string => v !== null)
                              .join(" • ")}
                          </p>
                        )}
                        {item.instructions && (
                          <p className="mt-0.5 text-[11px] text-slate-500">
                            {item.instructions}
                          </p>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          handleRemovePrescriptionItem(index);
                        }}
                        className="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold text-red-700 hover:bg-red-50"
                      >
                        Remover
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              <div className="grid grid-cols-2 gap-2">
                <div className="col-span-2">
                  <input
                    type="text"
                    value={medDraft.medication}
                    onChange={(event) => {
                      setMedDraft((prev) => ({ ...prev, medication: event.target.value }));
                    }}
                    placeholder="Medicamento * (ex.: Dipirona Sódica)"
                    className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
                  />
                </div>
                <input
                  type="text"
                  value={medDraft.dosage}
                  onChange={(event) => {
                    setMedDraft((prev) => ({ ...prev, dosage: event.target.value }));
                  }}
                  placeholder="Dose (ex.: 500 mg)"
                  className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547]"
                />
                <input
                  type="text"
                  value={medDraft.route}
                  onChange={(event) => {
                    setMedDraft((prev) => ({ ...prev, route: event.target.value }));
                  }}
                  placeholder="Via (ex.: Oral)"
                  className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547]"
                />
                <input
                  type="text"
                  value={medDraft.frequency}
                  onChange={(event) => {
                    setMedDraft((prev) => ({ ...prev, frequency: event.target.value }));
                  }}
                  placeholder="Frequência (ex.: 6/6h)"
                  className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547]"
                />
                <input
                  type="text"
                  value={medDraft.duration}
                  onChange={(event) => {
                    setMedDraft((prev) => ({ ...prev, duration: event.target.value }));
                  }}
                  placeholder="Duração (ex.: 5 dias)"
                  className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547]"
                />
                <input
                  type="text"
                  value={medDraft.quantity}
                  onChange={(event) => {
                    setMedDraft((prev) => ({ ...prev, quantity: event.target.value }));
                  }}
                  placeholder="Quantidade (ex.: 1 caixa)"
                  className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547]"
                />
                <input
                  type="text"
                  value={medDraft.instructions}
                  onChange={(event) => {
                    setMedDraft((prev) => ({ ...prev, instructions: event.target.value }));
                  }}
                  placeholder="Orientações (ex.: Se dor ou febre)"
                  className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547]"
                />
              </div>

              <button
                type="button"
                onClick={handleAddPrescriptionItem}
                className="w-full rounded-lg border border-[#1E7A84] bg-white px-3 py-1.5 text-xs font-semibold text-[#1E7A84] transition-colors hover:bg-[#E6F6F8]"
              >
                + Adicionar Medicamento
              </button>
            </div>
          )}

          {/* EXAM_REQUEST: Structured exam list builder */}
          {documentType === "EXAM_REQUEST" && (
            <div className="space-y-2 rounded-xl border border-[#C3E7EC] bg-[#F4FAFB] p-3">
              <span className="block text-[11px] font-bold uppercase tracking-wide text-[#1E7A84]">
                Exames Solicitados ({examsList.length})
              </span>

              {examsList.length > 0 && (
                <ul className="space-y-1">
                  {examsList.map((exam, index) => (
                    <li
                      key={`${exam}-${index}`}
                      className="flex items-center justify-between gap-2 rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547]"
                    >
                      <span className="truncate font-medium">
                        {index + 1}. {exam}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          handleRemoveExam(index);
                        }}
                        className="shrink-0 text-[11px] font-semibold text-red-700 hover:underline"
                      >
                        Remover
                      </button>
                    </li>
                  ))}
                </ul>
              )}

              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={examInput}
                  onChange={(event) => {
                    setExamInput(event.target.value);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      handleAddExam();
                    }
                  }}
                  placeholder="Ex.: Hemograma completo, TSH, Glicemia"
                  className="min-w-0 flex-1 rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
                />
                <button
                  type="button"
                  onClick={handleAddExam}
                  className="shrink-0 rounded-lg bg-[#1E7A84] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#17626A]"
                >
                  + Exame
                </button>
              </div>
            </div>
          )}

          {/* MEDICAL_CERTIFICATE: Start date, days off, purpose, CFM CID-10 auth */}
          {documentType === "MEDICAL_CERTIFICATE" && (
            <div className="space-y-2.5 rounded-xl border border-[#C3E7EC] bg-[#F4FAFB] p-3">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label
                    htmlFor="cert-start-date"
                    className="mb-1 block text-[11px] font-semibold text-[#263547]"
                  >
                    Data de Início
                  </label>
                  <input
                    id="cert-start-date"
                    type="date"
                    value={startDate}
                    onChange={(event) => {
                      setStartDate(event.target.value);
                    }}
                    className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="cert-days-off"
                    className="mb-1 block text-[11px] font-semibold text-[#263547]"
                  >
                    Dias de Afastamento
                  </label>
                  <input
                    id="cert-days-off"
                    type="number"
                    min={1}
                    max={365}
                    value={daysOff}
                    onChange={(event) => {
                      setDaysOff(event.target.value);
                    }}
                    className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs tabular-nums text-[#263547]"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="cert-purpose"
                  className="mb-1 block text-[11px] font-semibold text-[#263547]"
                >
                  Finalidade
                </label>
                <input
                  id="cert-purpose"
                  type="text"
                  value={purpose}
                  onChange={(event) => {
                    setPurpose(event.target.value);
                  }}
                  placeholder="Ex.: Afastamento laboral / escolar / comparecimento"
                  className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547]"
                />
              </div>

              <label className="flex items-start gap-2 text-xs font-semibold text-[#263547]">
                <input
                  type="checkbox"
                  checked={includeCid10}
                  onChange={(event) => {
                    setIncludeCid10(event.target.checked);
                  }}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-[#1E7A84]"
                />
                <span>
                  Incluir CID-10 com autorização expressa do paciente (Res. CFM nº 1.658/2002)
                </span>
              </label>

              {includeCid10 && (
                <div>
                  <label
                    htmlFor="cert-cid10"
                    className="mb-1 block text-[11px] font-semibold text-[#263547]"
                  >
                    Código CID-10 *
                  </label>
                  <input
                    id="cert-cid10"
                    type="text"
                    required
                    value={cid10Code}
                    onChange={(event) => {
                      setCid10Code(event.target.value.toUpperCase());
                    }}
                    placeholder="Ex.: J06.9"
                    className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 font-mono text-xs uppercase text-[#263547]"
                  />
                </div>
              )}
            </div>
          )}

          {/* REFERRAL: Target specialty + destination */}
          {documentType === "REFERRAL" && (
            <div className="grid gap-2 rounded-xl border border-[#C3E7EC] bg-[#F4FAFB] p-3">
              <div>
                <label
                  htmlFor="ref-specialty"
                  className="mb-1 block text-[11px] font-semibold text-[#263547]"
                >
                  Especialidade de Destino
                </label>
                <input
                  id="ref-specialty"
                  type="text"
                  value={targetSpecialty}
                  onChange={(event) => {
                    setTargetSpecialty(event.target.value);
                  }}
                  placeholder="Ex.: Cardiologia"
                  className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547]"
                />
              </div>
              <div>
                <label
                  htmlFor="ref-destination"
                  className="mb-1 block text-[11px] font-semibold text-[#263547]"
                >
                  Local / Profissional de Destino
                </label>
                <input
                  id="ref-destination"
                  type="text"
                  value={destination}
                  onChange={(event) => {
                    setDestination(event.target.value);
                  }}
                  placeholder="Ex.: Ambulatório de Especialidades / Dr(a)..."
                  className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547]"
                />
              </div>
            </div>
          )}

          {/* ULTRASOUND_REPORT: Structured report fields */}
          {documentType === "ULTRASOUND_REPORT" && (
            <div className="space-y-2.5 rounded-xl border border-[#C3E7EC] bg-[#F4FAFB] p-3">
              <div>
                <label
                  htmlFor="usg-exam-title"
                  className="mb-1 block text-[11px] font-semibold text-[#263547]"
                >
                  Exame Realizado
                </label>
                <input
                  id="usg-exam-title"
                  type="text"
                  value={examTitle}
                  onChange={(event) => {
                    setExamTitle(event.target.value);
                  }}
                  placeholder="Ex.: Ultrassonografia de Abdome Total"
                  className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547]"
                />
              </div>

              <div>
                <label
                  htmlFor="usg-indication"
                  className="mb-1 block text-[11px] font-semibold text-[#263547]"
                >
                  Indicação Clínica
                </label>
                <input
                  id="usg-indication"
                  type="text"
                  value={clinicalIndication}
                  onChange={(event) => {
                    setClinicalIndication(event.target.value);
                  }}
                  placeholder="Ex.: Dor em hipocôndrio direito"
                  className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547]"
                />
              </div>

              <div>
                <label
                  htmlFor="usg-technique"
                  className="mb-1 block text-[11px] font-semibold text-[#263547]"
                >
                  Técnica / Equipamento
                </label>
                <input
                  id="usg-technique"
                  type="text"
                  value={technique}
                  onChange={(event) => {
                    setTechnique(event.target.value);
                  }}
                  placeholder="Ex.: Transdutor convexo 3,5 MHz"
                  className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547]"
                />
              </div>

              <div>
                <span className="mb-1 block text-[11px] font-semibold text-[#263547]">
                  Achados Estruturados ({usgFindings.length})
                </span>
                {usgFindings.length > 0 && (
                  <ul className="mb-1.5 space-y-1">
                    {usgFindings.map((finding, index) => (
                      <li
                        key={`usg-finding-${index}`}
                        className="flex items-start justify-between gap-2 rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-[11px] text-[#263547]"
                      >
                        <span className="leading-snug">{finding}</span>
                        <button
                          type="button"
                          onClick={() => {
                            handleRemoveUsgFinding(index);
                          }}
                          className="shrink-0 font-semibold text-red-700 hover:underline"
                        >
                          Remover
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    value={usgFindingInput}
                    onChange={(event) => {
                      setUsgFindingInput(event.target.value);
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        handleAddUsgFinding();
                      }
                    }}
                    placeholder="Ex.: Fígado: dimensões e ecotextura normais"
                    className="min-w-0 flex-1 rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547]"
                  />
                  <button
                    type="button"
                    onClick={handleAddUsgFinding}
                    className="shrink-0 rounded-lg bg-[#1E7A84] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#17626A]"
                  >
                    + Achado
                  </button>
                </div>
              </div>

              <div>
                <label
                  htmlFor="usg-impression"
                  className="mb-1 block text-[11px] font-semibold text-[#263547]"
                >
                  Impressão Diagnóstica / Conclusão
                </label>
                <textarea
                  id="usg-impression"
                  rows={2}
                  value={impression}
                  onChange={(event) => {
                    setImpression(event.target.value);
                  }}
                  placeholder="Conclusão diagnóstica do exame..."
                  className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547]"
                />
              </div>

              <div>
                <label
                  htmlFor="usg-observations"
                  className="mb-1 block text-[11px] font-semibold text-[#263547]"
                >
                  Recomendações / Observações
                </label>
                <input
                  id="usg-observations"
                  type="text"
                  value={usgObservations}
                  onChange={(event) => {
                    setUsgObservations(event.target.value);
                  }}
                  placeholder="Correlação clínica, seguimento..."
                  className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547]"
                />
              </div>
            </div>
          )}

          <div>
            <label
              htmlFor="doc-body"
              className="mb-1 block text-[11px] font-semibold text-[#263547]"
            >
              {currentOption?.bodyLabel ?? "Conteúdo do Documento"}
            </label>
            <textarea
              id="doc-body"
              rows={documentType === "PRESCRIPTION" || documentType === "ULTRASOUND_REPORT" ? 3 : 4}
              required={isBodyRequired}
              value={body}
              onChange={(event) => {
                setBody(event.target.value);
              }}
              placeholder={currentOption?.bodyPlaceholder ?? "Digite o conteúdo do documento..."}
              className="w-full rounded-xl border border-[#C3E7EC] px-3 py-2 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
            />
          </div>

          <label className="flex items-center gap-2 rounded-lg border border-[#C3E7EC] bg-[#E6F6F8]/60 px-3 py-2 text-xs font-semibold text-[#263547]">
            <input
              type="checkbox"
              checked={releasedForReception}
              onChange={(event) => {
                setReleasedForReception(event.target.checked);
              }}
              className="h-4 w-4 accent-[#1E7A84]"
            />
            <span>Liberar para impressão na recepção</span>
          </label>

          <button
            type="submit"
            disabled={isSubmitting}
            className="w-full rounded-xl bg-[#263547] px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#1B2735] disabled:opacity-60"
          >
            {isSubmitting ? "Emitindo PDF..." : "Emitir Documento (PDF)"}
          </button>
        </form>
      </section>

      {/* Issued Documents List */}
      <section className="border-t border-[#E6F6F8] pt-4">
        <h4 className="mb-2.5 text-xs font-bold uppercase tracking-wide text-[#1E7A84]">
          Emitidos neste Atendimento ({documents.length})
        </h4>

        {isLoading ? (
          <p className="text-xs text-[#263547]/65">Carregando documentos...</p>
        ) : documents.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[#C3E7EC] bg-[#F4FAFB] p-4 text-center text-xs text-[#263547]/70">
            Nenhum documento emitido até o momento.
          </div>
        ) : (
          <ul className="space-y-2">
            {documents.map((doc) => (
              <li
                key={doc.id}
                className="rounded-xl border border-[#C3E7EC] bg-[#F4FAFB]/70 p-2.5"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex rounded-full border border-[#9ED8DF] bg-[#E6F6F8] px-2 py-0.5 text-[10px] font-semibold text-[#1E7A84]">
                        {DOC_TYPE_LABELS[doc.documentType]}
                      </span>
                      <span className="text-[10px] tabular-nums text-slate-500">
                        {formatDateTimeBahia(doc.issuedAt)}
                      </span>
                    </div>
                    <p className="mt-1 truncate text-xs font-bold text-[#263547]">
                      {doc.payload.title ?? DOC_TYPE_LABELS[doc.documentType]}
                    </p>
                    <p className="mt-0.5 font-mono text-[10px] text-slate-500">
                      {doc.verificationCode} •{" "}
                      {doc.releasedForReception ? "Recepção" : "Consultório"}
                    </p>
                  </div>

                  <a
                    href={`/api/v1/documents/${doc.id}/pdf`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="shrink-0 rounded-lg bg-[#1E7A84] px-2.5 py-1.5 text-[11px] font-semibold text-white shadow-2xs transition-colors hover:bg-[#17626A]"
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
