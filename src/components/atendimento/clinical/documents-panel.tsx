"use client";

import { useCallback, useId, useImperativeHandle, useRef, useState } from "react";
import type { Ref } from "react";
import { getTodayBahiaDateString } from "@/components/shared/quick-schedule-modal";
import type { SpecialtyPayload } from "@/lib/clinical/clinical-schemas";
import { extractApiErrorMessage } from "./types";
import { ConsentTermsSection } from "./consent-terms-section";
import { IssuedDocumentsList } from "./issued-documents-list";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Form } from "@/components/ui/form";
import type { FormErrors } from "@/components/ui/form";
import { InlineAlert } from "@/components/ui/inline-alert";
import { ultrasoundDocumentPrefill } from "./ultrasound/ultrasound-report-prefill";
import { TemplateStrip } from "./template-strip";
import type { MedicalDocumentType } from "./template-strip";
import { useUnsavedWorkGuard } from "@/lib/client/use-unsaved-work-guard";
import type { ClinicalDocumentDto, ClinicalTemplateDto } from "./api-schemas";
import {
  defaultPrescriptionTitle,
  isDefaultPrescriptionTitle,
  readOptionalString,
} from "./prescription-draft";
import type { PrescriptionCategoryValue } from "./prescription-draft";
import { PrescriptionBuilder } from "./prescription-builder";
import type { PrescriptionBuilderHandle, PrescriptionDraftStatus } from "./prescription-builder";
import { postDocument, useDocumentIssuance } from "./use-document-issuance";
import { CERTIFICATE_KIND_OPTIONS } from "./certificate-kind-options";
import type { MedicalCertificateKindValue } from "./certificate-kind-options";
import { AnaphylaxisPlanFields } from "./anaphylaxis-plan-fields";
import { MEDICAL_DOC_OPTIONS } from "./medical-document-options";
import { ExamRequestFields, useExamRequestDraft } from "./exam-request-fields";
import { MedicalCertificateFields, useMedicalCertificateDraft } from "./medical-certificate-fields";
import { ReferralFields, useReferralDraft } from "./referral-fields";
import { UltrasoundReportFields, useUltrasoundReportDraft } from "./ultrasound-report-fields";
import { useEncounterDocuments } from "./use-encounter-documents";

/** Lets the workspace shortcuts (`Alt+R`, `Alt+E`) start a document of a given type. */
export interface DocumentsPanelHandle {
  readonly selectType: (type: MedicalDocumentType) => void;
}

interface DocumentsPanelProps {
  readonly ref?: Ref<DocumentsPanelHandle>;
  readonly encounterId: string;
  readonly patientId: string;
  readonly primaryCid10Code: string | null;
  readonly specialtyPayload: SpecialtyPayload;
  readonly onCountChange?: (count: number) => void;
  readonly onDocumentCreated?: () => void;
}

/** The builder starts with nothing written and safety still loading. */
const INITIAL_PRESCRIPTION_STATUS: PrescriptionDraftStatus = {
  hasUnsavedWork: false,
  isSubmitBlocked: true,
  documentCount: 0,
};

function isMedicalDocumentType(value: string): value is MedicalDocumentType {
  return MEDICAL_DOC_OPTIONS.some((option) => option.value === value);
}

const CERTIFICATE_TITLES = CERTIFICATE_KIND_OPTIONS.map((option) => option.defaultTitle);

export function DocumentsPanel({
  ref,
  encounterId,
  patientId,
  primaryCid10Code,
  specialtyPayload,
  onCountChange,
  onDocumentCreated,
}: DocumentsPanelProps) {
  const headingId = useId();
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const {
    documents,
    isLoading,
    reload: loadDocuments,
  } = useEncounterDocuments(encounterId, setErrorMessage, onCountChange);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const issuance = useDocumentIssuance();
  // The body's error when the document has nothing to issue, shown by the Form next to it.
  const [fieldErrors, setFieldErrors] = useState<FormErrors>({});
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const [documentType, setDocumentType] = useState<MedicalDocumentType>("PRESCRIPTION");
  const [title, setTitle] = useState("Receituário Médico");
  const [body, setBody] = useState("");
  const [releasedForReception, setReleasedForReception] = useState(true);

  // The prescription draft lives in the builder; the panel only hears its status.
  const prescriptionBuilderRef = useRef<PrescriptionBuilderHandle>(null);
  const [prescriptionStatus, setPrescriptionStatus] = useState<PrescriptionDraftStatus>(
    INITIAL_PRESCRIPTION_STATUS,
  );
  const exams = useExamRequestDraft();
  const certificate = useMedicalCertificateDraft(primaryCid10Code);
  const referral = useReferralDraft();
  const ultrasound = useUltrasoundReportDraft();
  // Anaphylaxis action plan: the rescue medication (the allergens come from the chart)
  const [rescueMedication, setRescueMedication] = useState("");

  const isSubmitBlockedByUnverified =
    documentType === "PRESCRIPTION" && prescriptionStatus.isSubmitBlocked;

  // A document is never issued automatically, so a half-written one must not be lost silently.
  const hasUnissuedDocument =
    prescriptionStatus.hasUnsavedWork ||
    exams.hasInput ||
    certificate.hasInput ||
    referral.hasInput ||
    ultrasound.hasInput ||
    body.trim().length > 0 ||
    rescueMedication.trim().length > 0;
  useUnsavedWorkGuard(hasUnissuedDocument);

  function handleSelectType(nextType: MedicalDocumentType): void {
    setDocumentType(nextType);
    if (nextType === "PRESCRIPTION") {
      setTitle(defaultPrescriptionTitle(prescriptionBuilderRef.current?.category() ?? "SIMPLE"));
    } else if (nextType === "MEDICAL_CERTIFICATE") {
      const kindMeta = CERTIFICATE_KIND_OPTIONS.find((opt) => opt.value === certificate.kind);
      setTitle(kindMeta?.defaultTitle ?? "Atestado Médico");
    } else {
      const meta = MEDICAL_DOC_OPTIONS.find((opt) => opt.value === nextType);
      if (meta !== undefined) {
        setTitle(meta.defaultTitle);
      }
    }
    setErrorMessage(null);
    setSuccessMessage(null);
  }

  useImperativeHandle(ref, () => ({ selectType: handleSelectType }));

  /** A category change retitles the prescription unless the doctor wrote their own title. */
  const handlePrescriptionCategoryChange = useCallback(
    (nextCategory: PrescriptionCategoryValue): void => {
      setTitle((prev) =>
        isDefaultPrescriptionTitle(prev) ? defaultPrescriptionTitle(nextCategory) : prev,
      );
    },
    [],
  );

  const handleRepeatBody = useCallback((previousBody: string): void => {
    setBody((prev) => (prev.trim().length === 0 ? previousBody : prev));
  }, []);

  /** A kind change retitles the certificate unless the doctor wrote their own title. */
  function handleSelectCertificateKind(nextKind: MedicalCertificateKindValue): void {
    certificate.selectKind(nextKind);
    const kindMeta = CERTIFICATE_KIND_OPTIONS.find((opt) => opt.value === nextKind);
    if (
      kindMeta !== undefined &&
      (title.trim().length === 0 || CERTIFICATE_TITLES.includes(title))
    ) {
      setTitle(kindMeta.defaultTitle);
    }
  }

  function handleApplyTemplate(tpl: ClinicalTemplateDto): void {
    const content = tpl.content;
    const savedTitle = readOptionalString(content, "title");
    const savedBody = readOptionalString(content, "body");
    if (savedTitle !== null && savedTitle.trim().length > 0) {
      setTitle(savedTitle);
    }
    if (savedBody !== null) {
      setBody(savedBody);
    }
    if (documentType === "PRESCRIPTION") {
      prescriptionBuilderRef.current?.applyTemplate(content);
    } else if (documentType === "EXAM_REQUEST") {
      exams.applyTemplate(content);
    } else if (documentType === "MEDICAL_CERTIFICATE") {
      certificate.applyTemplate(content);
    } else if (documentType === "ULTRASOUND_REPORT") {
      ultrasound.applyTemplate(content);
    }
    setErrorMessage(null);
    setSuccessMessage(`Modelo "${tpl.title}" aplicado.`);
  }

  function buildTemplateContent(): Readonly<Record<string, unknown>> {
    const common = { title: title.trim(), body: body.trim() };
    if (documentType === "PRESCRIPTION") {
      const prescription = prescriptionBuilderRef.current?.templateContent();
      return prescription === undefined
        ? common
        : {
            ...common,
            items: prescription.items,
            prescriptionCategory: prescription.prescriptionCategory,
            continuousUse: prescription.continuousUse,
          };
    }
    if (documentType === "EXAM_REQUEST") return { ...common, exams: exams.effectiveExams() };
    if (documentType === "MEDICAL_CERTIFICATE") {
      return { ...common, ...certificate.templateContent() };
    }
    if (documentType === "ULTRASOUND_REPORT") return { ...common, ...ultrasound.templateContent() };
    return common;
  }

  async function handleDocumentRevoked(doc: ClinicalDocumentDto): Promise<void> {
    await loadDocuments();
    if (doc.documentType === "PRESCRIPTION") {
      prescriptionBuilderRef.current?.reloadLastPrescription();
    }
  }

  function handlePrefillFromUltrasound(): void {
    const prefill = ultrasoundDocumentPrefill(specialtyPayload);
    if (prefill === null) {
      return;
    }
    setDocumentType("ULTRASOUND_REPORT");
    setTitle(prefill.title);
    ultrasound.prefill(prefill, getTodayBahiaDateString());
    // Keep body clean so conclusion/findings are never duplicated in the rendered PDF
    setBody("");
    setErrorMessage(null);
    setSuccessMessage("Dados do laudo de ultrassonografia importados nos campos estruturados.");
  }

  /** The fields only this kind of document carries. */
  function kindPayload(): Readonly<Record<string, unknown>> {
    switch (documentType) {
      case "EXAM_REQUEST": {
        const list = exams.effectiveExams();
        return list.length > 0 ? { exams: list } : {};
      }
      case "MEDICAL_CERTIFICATE":
        return certificate.payloadFields();
      case "ANAPHYLAXIS_ACTION_PLAN":
        return { rescueMedication: rescueMedication.trim() };
      case "REFERRAL":
        return referral.payloadFields();
      case "ULTRASOUND_REPORT":
        return ultrasound.payloadFields();
      case "PRESCRIPTION":
        return {};
    }
  }

  const hasStructuredContent =
    (documentType === "PRESCRIPTION" && prescriptionStatus.hasUnsavedWork) ||
    (documentType === "EXAM_REQUEST" && exams.hasStructuredContent) ||
    (documentType === "ULTRASOUND_REPORT" && ultrasound.hasStructuredContent) ||
    (documentType === "ANAPHYLAXIS_ACTION_PLAN" && rescueMedication.trim().length > 0);

  async function handleSubmit(): Promise<void> {
    setErrorMessage(null);
    setFieldErrors({});
    setSuccessMessage(null);

    const trimmedBody = body.trim();
    if (trimmedBody.length === 0 && !hasStructuredContent) {
      setFieldErrors({ body: currentOption?.missingContentMessage ?? "Preencha este campo." });
      return;
    }
    const certificateError =
      documentType === "MEDICAL_CERTIFICATE" ? certificate.validationError() : null;
    if (certificateError !== null) {
      setErrorMessage(certificateError);
      return;
    }
    if (isSubmitBlockedByUnverified) {
      setErrorMessage(
        "Alergias e medicações não verificadas. Confirme a ciência do aviso antes de emitir.",
      );
      return;
    }
    if (!issuance.tryBegin()) {
      return;
    }
    setIsSubmitting(true);

    try {
      const trimmedTitle = title.trim();
      const payload: Record<string, unknown> = {
        encounterId,
        patientId,
        documentType,
        body: trimmedBody,
        releasedForReception,
        ...(trimmedTitle.length > 0 ? { title: trimmedTitle } : {}),
      };
      if (documentType === "PRESCRIPTION") {
        await prescriptionBuilderRef.current?.issue(payload);
        return;
      }
      const result = await postDocument({
        ...payload,
        idempotencyKey: issuance.key,
        ...kindPayload(),
      });
      if (!result.ok) {
        setErrorMessage(
          extractApiErrorMessage(result.json, "Não foi possível emitir o documento."),
        );
        return;
      }
      prescriptionBuilderRef.current?.reset();
      await completeIssue({ documentCount: 1 });
    } catch {
      setErrorMessage("Erro de comunicação ao emitir documento clínico.");
    } finally {
      issuance.end();
      setIsSubmitting(false);
    }
  }

  /** Clears the issued document's fields and refreshes the list. */
  async function completeIssue(outcome: { readonly documentCount: number }): Promise<void> {
    issuance.rotate();
    setBody("");
    exams.reset();
    certificate.reset();
    referral.reset();
    ultrasound.reset();
    setRescueMedication("");
    setSuccessMessage(
      documentType === "EXAM_REQUEST"
        ? "Solicitação emitida e exames adicionados à aba Exames para acompanhamento."
        : outcome.documentCount > 1
          ? `${outcome.documentCount} receitas emitidas e disponíveis em PDF.`
          : "Documento emitido com sucesso e disponível em PDF.",
    );
    await loadDocuments();
    onDocumentCreated?.();
  }

  const currentOption = MEDICAL_DOC_OPTIONS.find((opt) => opt.value === documentType);
  const isBodyRequired =
    documentType === "MEDICAL_CERTIFICATE" ||
    documentType === "REFERRAL" ||
    (documentType !== "ANAPHYLAXIS_ACTION_PLAN" && !hasStructuredContent);

  return (
    <div className="space-y-6 p-4">
      <section aria-labelledby={headingId} className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id={headingId} className="text-base font-semibold text-neutral-900">
            Novo documento
          </h3>
          {specialtyPayload.specialty === "ULTRASSONOGRAFIA" && (
            <Button size="sm" variant="secondary" onClick={handlePrefillFromUltrasound}>
              Importar laudo USG
            </Button>
          )}
        </div>

        {errorMessage !== null && <InlineAlert tone="error">{errorMessage}</InlineAlert>}
        {successMessage !== null && <InlineAlert tone="success">{successMessage}</InlineAlert>}

        <Form errors={fieldErrors} onSubmit={handleSubmit} className="space-y-5">
          <div className="@container">
            <div className="grid gap-3 @sm:grid-cols-2">
              <Field label="Tipo de documento" name="documentType">
                {(control) => (
                  <select
                    {...control}
                    value={documentType}
                    onChange={(event) => {
                      const next = event.target.value;
                      if (isMedicalDocumentType(next)) handleSelectType(next);
                    }}
                  >
                    {MEDICAL_DOC_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
              <Field label="Título no cabeçalho">
                {(control) => (
                  <input
                    {...control}
                    type="text"
                    value={title}
                    onChange={(event) => {
                      setTitle(event.target.value);
                    }}
                    placeholder="Título do documento"
                  />
                )}
              </Field>
            </div>
          </div>

          <TemplateStrip
            documentType={documentType}
            buildContent={buildTemplateContent}
            onApply={handleApplyTemplate}
            onError={setErrorMessage}
            onSuccess={setSuccessMessage}
          />

          {/* PRESCRIPTION: items, ANVISA RDC 471/2021, Portaria 344/1998 and live safety */}
          <PrescriptionBuilder
            ref={prescriptionBuilderRef}
            active={documentType === "PRESCRIPTION"}
            encounterId={encounterId}
            patientId={patientId}
            postPrescriptions={(payload) =>
              postDocument(payload, "/api/v1/documents/prescriptions")
            }
            onIssued={completeIssue}
            onCategoryChange={handlePrescriptionCategoryChange}
            onRepeatBody={handleRepeatBody}
            onError={setErrorMessage}
            onSuccess={setSuccessMessage}
            onStatusChange={setPrescriptionStatus}
          />

          {documentType === "ANAPHYLAXIS_ACTION_PLAN" && (
            <AnaphylaxisPlanFields
              patientId={patientId}
              rescueMedication={rescueMedication}
              onRescueMedicationChange={setRescueMedication}
            />
          )}
          {documentType === "EXAM_REQUEST" && <ExamRequestFields draft={exams} />}
          {documentType === "MEDICAL_CERTIFICATE" && (
            <MedicalCertificateFields
              draft={certificate}
              onKindChange={handleSelectCertificateKind}
            />
          )}
          {documentType === "REFERRAL" && <ReferralFields draft={referral} />}
          {documentType === "ULTRASOUND_REPORT" && <UltrasoundReportFields draft={ultrasound} />}

          <Field label={currentOption?.bodyLabel ?? "Conteúdo do documento"} name="body">
            {(control) => (
              <textarea
                {...control}
                rows={
                  documentType === "PRESCRIPTION" || documentType === "ULTRASOUND_REPORT" ? 3 : 4
                }
                aria-required={isBodyRequired}
                value={body}
                onChange={(event) => {
                  setBody(event.target.value);
                }}
                placeholder={currentOption?.bodyPlaceholder ?? "Digite o conteúdo do documento…"}
              />
            )}
          </Field>

          {/* The form's one action; Ctrl+Enter submits it from the prescription builder. */}
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-200 pt-4">
            <label className="flex items-center gap-2 text-sm text-neutral-800 pointer-coarse:min-h-11">
              <input
                type="checkbox"
                checked={releasedForReception}
                onChange={(event) => {
                  setReleasedForReception(event.target.checked);
                }}
                className="h-4 w-4 shrink-0 accent-primary-600"
              />
              Liberar para impressão na recepção
            </label>
            <div className="ml-auto">
              <Button
                type="submit"
                variant="primary"
                loading={isSubmitting}
                disabled={isSubmitBlockedByUnverified}
                aria-keyshortcuts={documentType === "PRESCRIPTION" ? "Control+Enter" : undefined}
              >
                {documentType === "PRESCRIPTION" && prescriptionStatus.documentCount > 1
                  ? "Emitir receitas"
                  : "Emitir documento (PDF)"}
              </Button>
            </div>
          </div>
        </Form>
      </section>

      <IssuedDocumentsList
        documents={documents}
        isLoading={isLoading}
        onError={setErrorMessage}
        onSuccess={setSuccessMessage}
        onRevoked={handleDocumentRevoked}
      />

      <ConsentTermsSection
        patientId={patientId}
        encounterId={encounterId}
        specialty={specialtyPayload.specialty}
      />
    </div>
  );
}
