"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { AutocompleteInput } from "@/components/shared/autocomplete-input";
import type {
  ClinicalDocumentType,
  ClinicalTemplateCategory,
  ConsentTermStatus,
} from "@/db/schema/enums";
import { searchExams, searchMedications } from "@/lib/catalogs/br-clinical-catalogs";
import type { BrExamCatalogItem, BrMedicationCatalogItem } from "@/lib/catalogs/br-clinical-catalogs";
import type { SpecialtyPayload } from "@/lib/clinical/clinical-schemas";
import {
  fetchPatientSafetyContext,
  subscribePatientSafetyChanged,
} from "@/lib/client/patient-safety";
import type { PatientSafetyContext } from "@/lib/client/patient-safety";
import { useLatestRequest } from "@/lib/client/use-latest-request";
import { evaluatePrescriptionSafety } from "@/lib/clinical/prescription-safety";
import type {
  ActiveAllergyInput,
  PrescriptionSafetyAlert,
} from "@/lib/clinical/prescription-safety";
import { getTcleTemplate, TCLE_TEMPLATES } from "@/lib/consents/tcle-templates";
import type { ConsentTemplateKey } from "@/lib/consents/tcle-templates";
import { extractApiErrorMessage, formatDateTimeBahia } from "./types";
import type { ClinicalDocumentDto, PrescriptionItemDto } from "./types";
import { apiFetch } from "@/lib/client/api-fetch";

type MedicalDocumentType = Exclude<ClinicalDocumentType, "PSYCHOLOGY_DECLARATION">;
type PrescriptionCategoryValue = "SIMPLE" | "ANTIMICROBIAL";
type PrescriptionUsageTypeValue = "USO_INTERNO" | "USO_EXTERNO";
type MedicalCertificateKindValue =
  | "AFASTAMENTO"
  | "COMPARECIMENTO"
  | "ACOMPANHAMENTO"
  | "SAUDE";

interface ExtendedPrescriptionItem extends PrescriptionItemDto {
  readonly pharmaceuticalForm?: string;
  readonly usageType?: PrescriptionUsageTypeValue;
}

const CERTIFICATE_KIND_OPTIONS: readonly {
  readonly value: MedicalCertificateKindValue;
  readonly label: string;
  readonly defaultTitle: string;
}[] = [
  {
    value: "AFASTAMENTO",
    label: "Atestado de Afastamento",
    defaultTitle: "Atestado Médico",
  },
  {
    value: "COMPARECIMENTO",
    label: "Declaração de Comparecimento",
    defaultTitle: "Declaração de Comparecimento",
  },
  {
    value: "ACOMPANHAMENTO",
    label: "Atestado de Acompanhamento",
    defaultTitle: "Atestado de Acompanhamento",
  },
  {
    value: "SAUDE",
    label: "Atestado de Saúde",
    defaultTitle: "Atestado de Saúde",
  },
];

function getTodayBahiaIsoDate(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bahia",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === "year")?.value ?? "";
  const m = parts.find((p) => p.type === "month")?.value ?? "";
  const d = parts.find((p) => p.type === "day")?.value ?? "";
  return y && m && d ? `${y}-${m}-${d}` : "";
}

interface ClinicalTemplateDto {
  readonly id: string;
  readonly professionalId: string;
  readonly category: ClinicalTemplateCategory;
  readonly title: string;
  readonly content: Record<string, unknown>;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface DocumentShareLinkState {
  readonly url: string;
  readonly expiresAt: string;
  readonly copied: boolean;
}

type MedicalConsentTemplateKey = Exclude<ConsentTemplateKey, "PSICOLOGIA_CONTRATO_SIGILO">;

const MEDICAL_TCLE_TEMPLATES = TCLE_TEMPLATES.filter((tpl) => tpl.domain === "MEDICAL");

function resolveDefaultConsentTemplateKey(
  specialty: SpecialtyPayload["specialty"],
): MedicalConsentTemplateKey {
  switch (specialty) {
    case "ALERGOLOGIA":
      return "ALERGOLOGIA_PRICK_TEST";
    case "ULTRASSONOGRAFIA":
      return "ULTRASSONOGRAFIA_EXAME";
    case "CLINICA_GERAL":
      return "CLINICA_GERAL_PROCEDIMENTO";
  }
}

interface ConsentTermDto {
  readonly id: string;
  readonly patientId: string;
  readonly encounterId: string | null;
  readonly templateKey: string;
  readonly title: string;
  readonly status: ConsentTermStatus;
  readonly signerName: string | null;
  readonly expiresAt: string;
  readonly signedAt: string | null;
  readonly createdAt: string;
}

interface GeneratedConsentLinkState {
  readonly id: string;
  readonly title: string;
  readonly url: string;
  readonly expiresAt: string;
  readonly copied: boolean;
}

const CONSENT_STATUS_META: Readonly<
  Record<
    ConsentTermStatus,
    { readonly label: string; readonly className: string }
  >
> = {
  PENDING: {
    label: "Pendente",
    className: "border-amber-300 bg-amber-50 text-amber-900",
  },
  SIGNED: {
    label: "Assinado",
    className: "border-emerald-300 bg-emerald-50 text-emerald-900",
  },
  EXPIRED: {
    label: "Expirado",
    className: "border-slate-300 bg-slate-100 text-slate-700",
  },
};

function resolveTemplateCategory(docType: MedicalDocumentType): ClinicalTemplateCategory | null {
  switch (docType) {
    case "PRESCRIPTION":
      return "PRESCRIPTION";
    case "EXAM_REQUEST":
      return "EXAM_REQUEST";
    case "MEDICAL_CERTIFICATE":
      return "MEDICAL_CERTIFICATE";
    case "ULTRASOUND_REPORT":
      return "ULTRASOUND_REPORT";
    case "REFERRAL":
      return null;
  }
}

function readOptionalString(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === "string" ? value : null;
}

function readOptionalBoolean(record: Record<string, unknown>, key: string): boolean | null {
  const value = record[key];
  return typeof value === "boolean" ? value : null;
}

function readStringArray(record: Record<string, unknown>, key: string): readonly string[] | null {
  const value = record[key];
  if (!Array.isArray(value)) {
    return null;
  }
  return value.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

function readPrescriptionItems(
  record: Record<string, unknown>,
  key: string,
): readonly ExtendedPrescriptionItem[] | null {
  const value = record[key];
  if (!Array.isArray(value)) {
    return null;
  }
  const result: ExtendedPrescriptionItem[] = [];
  for (const entry of value) {
    if (typeof entry !== "object" || entry === null) {
      continue;
    }
    const obj = entry as Record<string, unknown>;
    if (typeof obj.medication !== "string" || obj.medication.trim().length === 0) {
      continue;
    }
    const item: {
      medication: string;
      dosage?: string;
      pharmaceuticalForm?: string;
      usageType?: PrescriptionUsageTypeValue;
      route?: string;
      frequency?: string;
      duration?: string;
      quantity?: string;
      instructions?: string;
    } = {
      medication: obj.medication.trim(),
    };
    if (typeof obj.dosage === "string" && obj.dosage.trim().length > 0) item.dosage = obj.dosage;
    if (typeof obj.pharmaceuticalForm === "string" && obj.pharmaceuticalForm.trim().length > 0)
      item.pharmaceuticalForm = obj.pharmaceuticalForm;
    if (obj.usageType === "USO_INTERNO" || obj.usageType === "USO_EXTERNO")
      item.usageType = obj.usageType;
    if (typeof obj.route === "string" && obj.route.trim().length > 0) item.route = obj.route;
    if (typeof obj.frequency === "string" && obj.frequency.trim().length > 0)
      item.frequency = obj.frequency;
    if (typeof obj.duration === "string" && obj.duration.trim().length > 0)
      item.duration = obj.duration;
    if (typeof obj.quantity === "string" && obj.quantity.trim().length > 0)
      item.quantity = obj.quantity;
    if (typeof obj.instructions === "string" && obj.instructions.trim().length > 0)
      item.instructions = obj.instructions;
    result.push(item);
  }
  return result;
}

interface ClinicalDocumentListDto extends ClinicalDocumentDto {
  readonly revocationReason?: string | null;
}

interface DocumentsPanelProps {
  readonly encounterId: string;
  readonly patientId: string;
  readonly primaryCid10Code: string | null;
  readonly specialtyPayload: SpecialtyPayload;
  readonly onCountChange?: (count: number) => void;
  readonly onDocumentCreated?: () => void;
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
  readonly usageType: "" | PrescriptionUsageTypeValue;
  readonly route: string;
  readonly frequency: string;
  readonly duration: string;
  readonly quantity: string;
  readonly instructions: string;
}

const EMPTY_PRESCRIPTION_DRAFT: DraftPrescriptionItem = {
  medication: "",
  dosage: "",
  usageType: "",
  route: "",
  frequency: "",
  duration: "",
  quantity: "",
  instructions: "",
};

function buildAllergyAlertSignature(alerts: readonly PrescriptionSafetyAlert[]): string {
  return alerts
    .filter(
      (alert) => alert.kind === "ALLERGY_DIRECT" || alert.kind === "ALLERGY_CROSS_REACTIVITY",
    )
    .map((alert) => alert.id)
    .join("|");
}

function toCleanPrescriptionItem(draft: DraftPrescriptionItem): ExtendedPrescriptionItem {
  const item: {
    medication: string;
    dosage?: string;
    usageType?: PrescriptionUsageTypeValue;
    route?: string;
    frequency?: string;
    duration?: string;
    quantity?: string;
    instructions?: string;
  } = {
    medication: draft.medication.trim(),
  };
  if (draft.dosage.trim().length > 0) item.dosage = draft.dosage.trim();
  if (draft.usageType === "USO_INTERNO" || draft.usageType === "USO_EXTERNO") {
    item.usageType = draft.usageType;
  }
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
  onDocumentCreated,
}: DocumentsPanelProps) {
  const [documents, setDocuments] = useState<readonly ClinicalDocumentListDto[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  const [documentType, setDocumentType] = useState<MedicalDocumentType>("PRESCRIPTION");
  const [title, setTitle] = useState("Receituário Médico");
  const [body, setBody] = useState("");
  const [releasedForReception, setReleasedForReception] = useState(true);

  // Prescription structured items & ANVISA RDC 471/2021 antimicrobial mode
  const [prescriptionCategory, setPrescriptionCategory] =
    useState<PrescriptionCategoryValue>("SIMPLE");
  const [continuousUse, setContinuousUse] = useState(false);
  const [antimicrobialAutoNote, setAntimicrobialAutoNote] = useState(false);
  const [prescriptionItems, setPrescriptionItems] = useState<readonly ExtendedPrescriptionItem[]>(
    [],
  );
  const [medDraft, setMedDraft] = useState<DraftPrescriptionItem>(EMPTY_PRESCRIPTION_DRAFT);

  // Exam request structured list
  const [examsList, setExamsList] = useState<readonly string[]>([]);
  const [examInput, setExamInput] = useState("");

  // Medical certificate fields (CFM Res. 2.381/2024)
  const [certificateKind, setCertificateKind] =
    useState<MedicalCertificateKindValue>("AFASTAMENTO");
  const [startDate, setStartDate] = useState("");
  const [daysOff, setDaysOff] = useState("1");
  const [purpose, setPurpose] = useState("");
  const [attendanceDate, setAttendanceDate] = useState("");
  const [startTime, setStartTime] = useState("");
  const [endTime, setEndTime] = useState("");
  const [companionName, setCompanionName] = useState("");
  const [companionCpf, setCompanionCpf] = useState("");
  const [includeCid10, setIncludeCid10] = useState(false);
  const [cid10Code, setCid10Code] = useState(primaryCid10Code ?? "");

  // Referral fields
  const [targetSpecialty, setTargetSpecialty] = useState("");
  const [destination, setDestination] = useState("");

  // Ultrasound report structured fields
  const [examTitle, setExamTitle] = useState("");
  const [examDate, setExamDate] = useState("");
  const [equipment, setEquipment] = useState("");
  const [clinicalIndication, setClinicalIndication] = useState("");
  const [technique, setTechnique] = useState("");
  const [usgFindings, setUsgFindings] = useState<readonly string[]>([]);
  const [usgFindingInput, setUsgFindingInput] = useState("");
  const [impression, setImpression] = useState("");
  const [usgObservations, setUsgObservations] = useState("");

  // Favorite templates state
  const [templates, setTemplates] = useState<readonly ClinicalTemplateDto[]>([]);
  const [isLoadingTemplates, setIsLoadingTemplates] = useState(false);
  const [showSaveTemplateForm, setShowSaveTemplateForm] = useState(false);
  const [templateTitleInput, setTemplateTitleInput] = useState("");
  const [isSavingTemplate, setIsSavingTemplate] = useState(false);
  const [deletingTemplateId, setDeletingTemplateId] = useState<string | null>(null);

  // Repeat last prescription state
  const [lastPrescription, setLastPrescription] = useState<ClinicalDocumentDto | null>(null);

  // Document share links state
  const [sharingDocId, setSharingDocId] = useState<string | null>(null);
  const [shareLinksByDocId, setShareLinksByDocId] = useState<
    Readonly<Record<string, DocumentShareLinkState>>
  >({});

  // Document revocation inline form state
  const [revokingDocId, setRevokingDocId] = useState<string | null>(null);
  const [revokeReason, setRevokeReason] = useState("");
  const [isRevokingDoc, setIsRevokingDoc] = useState(false);

  // Live prescription safety state (active allergies + continuous medications)
  const [activeAllergies, setActiveAllergies] = useState<readonly ActiveAllergyInput[]>([]);
  const [activeMedications, setActiveMedications] = useState<readonly string[]>([]);
  const [allergyAcknowledged, setAllergyAcknowledged] = useState(false);
  const [safetyStatus, setSafetyStatus] = useState<"loading" | "ready" | "failed">("loading");
  const [unverifiedAcknowledged, setUnverifiedAcknowledged] = useState(false);
  const beginSafetyRequest = useLatestRequest();

  // TCLE Consent Terms state
  const initialConsentKey = resolveDefaultConsentTemplateKey(specialtyPayload.specialty);
  const [isConsentsOpen, setIsConsentsOpen] = useState(false);
  const [consents, setConsents] = useState<readonly ConsentTermDto[]>([]);
  const [isLoadingConsents, setIsLoadingConsents] = useState(false);
  const [consentTemplateKey, setConsentTemplateKey] =
    useState<MedicalConsentTemplateKey>(initialConsentKey);
  const [consentTitle, setConsentTitle] = useState<string>(
    () => getTcleTemplate(initialConsentKey).title,
  );
  const [isCreatingConsent, setIsCreatingConsent] = useState(false);
  const [consentError, setConsentError] = useState<string | null>(null);
  const [generatedConsentLink, setGeneratedConsentLink] =
    useState<GeneratedConsentLinkState | null>(null);

  const medicationSuggestions = useMemo(
    () => searchMedications(medDraft.medication, 10),
    [medDraft.medication],
  );

  const examSuggestions = useMemo(() => searchExams(examInput, 10), [examInput]);

  const refreshSafetyContext = useCallback(async (): Promise<PatientSafetyContext | null> => {
    const isLatest = beginSafetyRequest();
    const context = await fetchPatientSafetyContext(patientId);
    if (isLatest()) {
      if (context === null) {
        setSafetyStatus("failed");
      } else {
        setActiveAllergies(context.allergies);
        setActiveMedications(context.medications);
        setSafetyStatus("ready");
        setUnverifiedAcknowledged(false);
      }
    }
    return context;
  }, [patientId, beginSafetyRequest]);

  // Re-check on mount, when a prescription is being written, and after edits during the consultation.
  useEffect(() => {
    const refresh = (): void => {
      void refreshSafetyContext();
    };
    refresh();
    window.addEventListener("focus", refresh);
    const unsubscribe = subscribePatientSafetyChanged(refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      unsubscribe();
    };
  }, [refreshSafetyContext, documentType]);

  const safetyAlerts = useMemo(() => {
    if (documentType !== "PRESCRIPTION") {
      return [];
    }
    const prescribedMedications = prescriptionItems.map((item) => item.medication);
    const trimmedDraft = medDraft.medication.trim();
    if (trimmedDraft.length > 0) {
      prescribedMedications.push(trimmedDraft);
    }
    if (prescribedMedications.length === 0) {
      return [];
    }
    return evaluatePrescriptionSafety({
      prescribedMedications,
      activeAllergies,
      activeMedications,
    });
  }, [documentType, prescriptionItems, medDraft.medication, activeAllergies, activeMedications]);

  const allergyAlertSignature = useMemo(
    () => buildAllergyAlertSignature(safetyAlerts),
    [safetyAlerts],
  );

  const hasAllergySafetyAlert = allergyAlertSignature.length > 0;
  const isSubmitBlockedByAllergy =
    documentType === "PRESCRIPTION" && hasAllergySafetyAlert && !allergyAcknowledged;
  const isSubmitBlockedByUnverified =
    documentType === "PRESCRIPTION" &&
    (safetyStatus === "loading" || (safetyStatus === "failed" && !unverifiedAcknowledged));

  useEffect(() => {
    setAllergyAcknowledged(false);
  }, [allergyAlertSignature]);

  const loadConsents = useCallback(async (): Promise<void> => {
    setIsLoadingConsents(true);
    try {
      const response = await apiFetch(
        `/api/v1/consents?patientId=${encodeURIComponent(patientId)}`,
        {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
        },
      );
      if (!response.ok) {
        return;
      }
      const json: unknown = await response.json().catch(() => null);
      if (
        typeof json === "object" &&
        json !== null &&
        "data" in json &&
        Array.isArray(json.data)
      ) {
        setConsents(json.data as readonly ConsentTermDto[]);
      }
    } catch {
      // Non-blocking consent list load
    } finally {
      setIsLoadingConsents(false);
    }
  }, [patientId]);

  useEffect(() => {
    void loadConsents();
  }, [loadConsents]);

  function handleSelectConsentTemplate(nextKey: MedicalConsentTemplateKey): void {
    setConsentTemplateKey(nextKey);
    setConsentTitle(getTcleTemplate(nextKey).title);
    setConsentError(null);
  }

  async function handleCreateConsent(): Promise<void> {
    const trimmedTitle = consentTitle.trim();
    if (trimmedTitle.length < 3) {
      setConsentError("Informe um título com ao menos 3 caracteres para o termo.");
      return;
    }

    const template = getTcleTemplate(consentTemplateKey);
    setIsCreatingConsent(true);
    setConsentError(null);

    try {
      const response = await apiFetch("/api/v1/consents", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          patientId,
          encounterId,
          templateKey: template.key,
          title: trimmedTitle,
          bodyText: template.bodyText,
        }),
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setConsentError(
          extractApiErrorMessage(json, "Não foi possível gerar o link do termo de consentimento."),
        );
        return;
      }

      if (
        typeof json === "object" &&
        json !== null &&
        "data" in json &&
        typeof json.data === "object" &&
        json.data !== null &&
        "path" in json.data &&
        typeof json.data.path === "string" &&
        "consent" in json.data &&
        typeof json.data.consent === "object" &&
        json.data.consent !== null
      ) {
        const consentObj = json.data.consent as ConsentTermDto;
        const origin = typeof window !== "undefined" ? window.location.origin : "";
        const fullUrl = `${origin}${json.data.path}`;

        setGeneratedConsentLink({
          id: consentObj.id,
          title: consentObj.title,
          url: fullUrl,
          expiresAt: consentObj.expiresAt,
          copied: false,
        });
        setIsConsentsOpen(true);
        await loadConsents();
      }
    } catch {
      setConsentError("Erro de comunicação ao gerar o link de assinatura do termo.");
    } finally {
      setIsCreatingConsent(false);
    }
  }

  async function handleCopyConsentLink(url: string): Promise<void> {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard !== undefined) {
        await navigator.clipboard.writeText(url);
        setGeneratedConsentLink((prev) => (prev !== null ? { ...prev, copied: true } : null));
      }
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  }

  const templateCategory = resolveTemplateCategory(documentType);

  const loadTemplates = useCallback(async (category: ClinicalTemplateCategory): Promise<void> => {
    setIsLoadingTemplates(true);
    try {
      const response = await apiFetch(
        `/api/v1/templates?category=${encodeURIComponent(category)}`,
        {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
        },
      );
      if (!response.ok) {
        return;
      }
      const json: unknown = await response.json().catch(() => null);
      if (
        typeof json === "object" &&
        json !== null &&
        "data" in json &&
        Array.isArray(json.data)
      ) {
        setTemplates(json.data as readonly ClinicalTemplateDto[]);
      }
    } catch {
      // Non-blocking template load
    } finally {
      setIsLoadingTemplates(false);
    }
  }, []);

  useEffect(() => {
    if (templateCategory === null) {
      setTemplates([]);
      setShowSaveTemplateForm(false);
      return;
    }
    void loadTemplates(templateCategory);
  }, [templateCategory, loadTemplates]);

  const loadLastPrescription = useCallback(async (): Promise<void> => {
    try {
      const response = await apiFetch(
        `/api/v1/documents?patientId=${encodeURIComponent(patientId)}`,
        {
          method: "GET",
          credentials: "same-origin",
          cache: "no-store",
        },
      );
      if (!response.ok) {
        return;
      }
      const json: unknown = await response.json().catch(() => null);
      if (
        typeof json === "object" &&
        json !== null &&
        "data" in json &&
        Array.isArray(json.data)
      ) {
        const allDocs = json.data as readonly ClinicalDocumentDto[];
        const validPrescriptions = allDocs
          .filter(
            (doc) =>
              doc.documentType === "PRESCRIPTION" &&
              doc.revokedAt === null &&
              Array.isArray(doc.payload.items) &&
              doc.payload.items.length > 0,
          )
          .sort((a, b) => new Date(b.issuedAt).getTime() - new Date(a.issuedAt).getTime());

        const previousEncounterRx = validPrescriptions.find(
          (doc) => doc.encounterId !== encounterId,
        );
        setLastPrescription(previousEncounterRx ?? validPrescriptions[0] ?? null);
      }
    } catch {
      // Non-blocking previous prescription lookup
    }
  }, [patientId, encounterId]);

  useEffect(() => {
    void loadLastPrescription();
  }, [loadLastPrescription]);

  useEffect(() => {
    if (primaryCid10Code !== null && cid10Code.trim().length === 0) {
      setCid10Code(primaryCid10Code);
    }
  }, [primaryCid10Code, cid10Code]);

  const loadDocuments = useCallback(async (): Promise<void> => {
    setIsLoading(true);
    try {
      const response = await apiFetch(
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
        const list = json.data as readonly ClinicalDocumentListDto[];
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
    if (nextType === "PRESCRIPTION") {
      setTitle(
        prescriptionCategory === "ANTIMICROBIAL"
          ? "Receituário de Antimicrobianos"
          : "Receituário Médico",
      );
    } else if (nextType === "MEDICAL_CERTIFICATE") {
      const kindMeta = CERTIFICATE_KIND_OPTIONS.find((opt) => opt.value === certificateKind);
      setTitle(kindMeta?.defaultTitle ?? "Atestado Médico");
    } else {
      const meta = MEDICAL_DOC_OPTIONS.find((opt) => opt.value === nextType);
      if (meta !== undefined) {
        setTitle(meta.defaultTitle);
      }
    }
    setAntimicrobialAutoNote(false);
    setErrorMessage(null);
    setSuccessMessage(null);
  }

  function handleSelectPrescriptionCategory(nextCategory: PrescriptionCategoryValue): void {
    setPrescriptionCategory(nextCategory);
    if (nextCategory === "SIMPLE") {
      setContinuousUse(false);
      setAntimicrobialAutoNote(false);
    }
    if (
      title.trim().length === 0 ||
      title === "Receituário Médico" ||
      title === "Receituário de Antimicrobianos"
    ) {
      setTitle(
        nextCategory === "ANTIMICROBIAL" ? "Receituário de Antimicrobianos" : "Receituário Médico",
      );
    }
  }

  function handleSelectMedicationFromCatalog(item: BrMedicationCatalogItem): void {
    setMedDraft((prev) => ({
      ...prev,
      medication: item.name,
      dosage: item.defaultDosage,
      route: item.defaultRoute,
      frequency: item.defaultFrequency,
      duration: item.defaultDuration,
      quantity: item.defaultQuantity,
      usageType: item.usageType,
    }));
    if (item.isAntimicrobial && prescriptionCategory !== "ANTIMICROBIAL") {
      handleSelectPrescriptionCategory("ANTIMICROBIAL");
      setAntimicrobialAutoNote(true);
    }
  }

  function handleSelectExamFromCatalog(item: BrExamCatalogItem): void {
    setExamsList((prev) => {
      const alreadyExists = prev.some(
        (existing) => existing.trim().toLowerCase() === item.name.trim().toLowerCase(),
      );
      return alreadyExists ? prev : [...prev, item.name];
    });
    setExamInput("");
  }

  function handleSelectCertificateKind(nextKind: MedicalCertificateKindValue): void {
    setCertificateKind(nextKind);
    if (nextKind === "COMPARECIMENTO") {
      setIncludeCid10(false);
    }
    const kindMeta = CERTIFICATE_KIND_OPTIONS.find((opt) => opt.value === nextKind);
    const knownDefaultTitles = CERTIFICATE_KIND_OPTIONS.map((opt) => opt.defaultTitle);
    if (
      kindMeta !== undefined &&
      (title.trim().length === 0 || knownDefaultTitles.includes(title))
    ) {
      setTitle(kindMeta.defaultTitle);
    }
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
      const items = readPrescriptionItems(content, "items");
      if (items !== null) {
        setPrescriptionItems(items);
      }
      const savedCategory = readOptionalString(content, "prescriptionCategory");
      if (savedCategory === "SIMPLE" || savedCategory === "ANTIMICROBIAL") {
        setPrescriptionCategory(savedCategory);
      }
      const savedContinuous = readOptionalBoolean(content, "continuousUse");
      if (savedContinuous !== null) {
        setContinuousUse(savedContinuous);
      }
    } else if (documentType === "EXAM_REQUEST") {
      const exams = readStringArray(content, "exams");
      if (exams !== null) {
        setExamsList(exams);
      }
    } else if (documentType === "MEDICAL_CERTIFICATE") {
      const savedKind = readOptionalString(content, "certificateKind");
      if (
        savedKind === "AFASTAMENTO" ||
        savedKind === "COMPARECIMENTO" ||
        savedKind === "ACOMPANHAMENTO" ||
        savedKind === "SAUDE"
      ) {
        setCertificateKind(savedKind);
      }
      const savedDaysOff = readOptionalString(content, "daysOff");
      if (savedDaysOff !== null) {
        setDaysOff(savedDaysOff);
      }
      const savedPurpose = readOptionalString(content, "purpose");
      if (savedPurpose !== null) {
        setPurpose(savedPurpose);
      }
      const savedIncludeCid = readOptionalBoolean(content, "includeCid10");
      if (savedIncludeCid !== null) {
        setIncludeCid10(savedKind === "COMPARECIMENTO" ? false : savedIncludeCid);
      }
    } else if (documentType === "ULTRASOUND_REPORT") {
      const savedExamTitle = readOptionalString(content, "examTitle");
      if (savedExamTitle !== null) setExamTitle(savedExamTitle);
      const savedEquipment = readOptionalString(content, "equipment");
      if (savedEquipment !== null) setEquipment(savedEquipment);
      const savedInd = readOptionalString(content, "clinicalIndication");
      if (savedInd !== null) setClinicalIndication(savedInd);
      const savedTech = readOptionalString(content, "technique");
      if (savedTech !== null) setTechnique(savedTech);
      const savedFindings = readStringArray(content, "findings");
      if (savedFindings !== null) setUsgFindings(savedFindings);
      const savedImpression = readOptionalString(content, "impression");
      if (savedImpression !== null) setImpression(savedImpression);
      const savedObs = readOptionalString(content, "observations");
      if (savedObs !== null) setUsgObservations(savedObs);
    }

    setErrorMessage(null);
    setSuccessMessage(`Modelo "${tpl.title}" aplicado.`);
  }

  async function handleSaveTemplate(): Promise<void> {
    if (templateCategory === null) {
      return;
    }
    const cleanTitle = templateTitleInput.trim();
    if (cleanTitle.length === 0) {
      setErrorMessage("Informe um título para salvar o modelo favorito.");
      return;
    }

    const content: Record<string, unknown> = {
      title: title.trim(),
      body: body.trim(),
    };

    if (documentType === "PRESCRIPTION") {
      const itemsToSave =
        medDraft.medication.trim().length > 0
          ? [...prescriptionItems, toCleanPrescriptionItem(medDraft)]
          : prescriptionItems;
      content.items = itemsToSave;
      content.prescriptionCategory = prescriptionCategory;
      content.continuousUse = continuousUse;
    } else if (documentType === "EXAM_REQUEST") {
      const examsToSave =
        examInput.trim().length > 0 ? [...examsList, examInput.trim()] : examsList;
      content.exams = examsToSave;
    } else if (documentType === "MEDICAL_CERTIFICATE") {
      content.certificateKind = certificateKind;
      content.daysOff = daysOff;
      content.purpose = purpose.trim();
      content.includeCid10 = certificateKind === "COMPARECIMENTO" ? false : includeCid10;
    } else if (documentType === "ULTRASOUND_REPORT") {
      const findingsToSave =
        usgFindingInput.trim().length > 0
          ? [...usgFindings, usgFindingInput.trim()]
          : usgFindings;
      content.examTitle = examTitle.trim();
      content.equipment = equipment.trim();
      content.clinicalIndication = clinicalIndication.trim();
      content.technique = technique.trim();
      content.findings = findingsToSave;
      content.impression = impression.trim();
      content.observations = usgObservations.trim();
    }

    setIsSavingTemplate(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const response = await apiFetch("/api/v1/templates", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category: templateCategory,
          title: cleanTitle,
          content,
        }),
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setErrorMessage(extractApiErrorMessage(json, "Não foi possível salvar o modelo favorito."));
        return;
      }
      setTemplateTitleInput("");
      setShowSaveTemplateForm(false);
      setSuccessMessage(`Modelo "${cleanTitle}" salvo nos seus favoritos.`);
      await loadTemplates(templateCategory);
    } catch {
      setErrorMessage("Erro de comunicação ao salvar o modelo favorito.");
    } finally {
      setIsSavingTemplate(false);
    }
  }

  async function handleDeleteTemplate(templateId: string, templateName: string): Promise<void> {
    if (templateCategory === null) {
      return;
    }
    setDeletingTemplateId(templateId);
    setErrorMessage(null);
    try {
      const response = await apiFetch(`/api/v1/templates/${encodeURIComponent(templateId)}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setErrorMessage(extractApiErrorMessage(json, "Não foi possível excluir o modelo."));
        return;
      }
      setTemplates((prev) => prev.filter((item) => item.id !== templateId));
      setSuccessMessage(`Modelo "${templateName}" removido.`);
    } catch {
      setErrorMessage("Erro de comunicação ao excluir o modelo.");
    } finally {
      setDeletingTemplateId(null);
    }
  }

  function handleRepeatLastPrescription(): void {
    if (lastPrescription === null || lastPrescription.payload.items === undefined) {
      return;
    }
    const clonedItems: PrescriptionItemDto[] = lastPrescription.payload.items.map((item) => ({
      ...item,
    }));
    setPrescriptionItems(clonedItems);
    if (lastPrescription.payload.body.trim().length > 0 && body.trim().length === 0) {
      setBody(lastPrescription.payload.body);
    }
    setErrorMessage(null);
    setSuccessMessage(
      `Última receita repetida (${clonedItems.length} ${clonedItems.length === 1 ? "medicamento" : "medicamentos"}).`,
    );
  }

  async function copyShareUrl(docId: string, url: string): Promise<void> {
    try {
      if (typeof navigator !== "undefined" && navigator.clipboard !== undefined) {
        await navigator.clipboard.writeText(url);
        setShareLinksByDocId((prev) => {
          const current = prev[docId];
          if (current === undefined) {
            return prev;
          }
          return {
            ...prev,
            [docId]: { ...current, copied: true },
          };
        });
      }
    } catch {
      // Clipboard may be unavailable in restricted contexts
    }
  }

  async function handleShareDocument(doc: ClinicalDocumentDto): Promise<void> {
    setSharingDocId(doc.id);
    setErrorMessage(null);
    try {
      const response = await apiFetch(`/api/v1/documents/${encodeURIComponent(doc.id)}/share`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setErrorMessage(
          extractApiErrorMessage(json, "Não foi possível gerar o link protegido do documento."),
        );
        return;
      }
      if (
        typeof json === "object" &&
        json !== null &&
        "data" in json &&
        typeof json.data === "object" &&
        json.data !== null &&
        "path" in json.data &&
        typeof json.data.path === "string"
      ) {
        const origin = typeof window !== "undefined" ? window.location.origin : "";
        const fullUrl = `${origin}${json.data.path}`;
        const expiresAt =
          "expiresAt" in json.data && typeof json.data.expiresAt === "string"
            ? json.data.expiresAt
            : "";

        let copied = false;
        try {
          if (typeof navigator !== "undefined" && navigator.clipboard !== undefined) {
            await navigator.clipboard.writeText(fullUrl);
            copied = true;
          }
        } catch {
          copied = false;
        }

        setShareLinksByDocId((prev) => ({
          ...prev,
          [doc.id]: { url: fullUrl, expiresAt, copied },
        }));
        setSuccessMessage(
          copied
            ? "Link protegido por CPF gerado e copiado para a área de transferência."
            : "Link protegido por CPF gerado com sucesso.",
        );
      }
    } catch {
      setErrorMessage("Erro de comunicação ao gerar o link de compartilhamento.");
    } finally {
      setSharingDocId(null);
    }
  }

  async function handleRevokeDocument(doc: ClinicalDocumentListDto): Promise<void> {
    const trimmedReason = revokeReason.trim();
    if (trimmedReason.length < 3) {
      setErrorMessage("Informe o motivo da anulação (mínimo de 3 caracteres).");
      return;
    }

    setIsRevokingDoc(true);
    setErrorMessage(null);
    setSuccessMessage(null);
    try {
      const response = await apiFetch(`/api/v1/documents/${encodeURIComponent(doc.id)}/revoke`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: trimmedReason }),
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setErrorMessage(extractApiErrorMessage(json, "Não foi possível anular o documento."));
        return;
      }

      setRevokingDocId(null);
      setRevokeReason("");
      setShareLinksByDocId((prev) => {
        if (prev[doc.id] === undefined) {
          return prev;
        }
        const next = { ...prev };
        delete next[doc.id];
        return next;
      });
      setSuccessMessage("Documento anulado com sucesso.");
      await loadDocuments();
      if (doc.documentType === "PRESCRIPTION") {
        void loadLastPrescription();
      }
    } catch {
      setErrorMessage("Erro de comunicação ao anular o documento clínico.");
    } finally {
      setIsRevokingDoc(false);
    }
  }

  function handlePrefillFromUltrasound(): void {
    if (specialtyPayload.specialty !== "ULTRASSONOGRAFIA") {
      return;
    }
    setDocumentType("ULTRASOUND_REPORT");
    const resolvedTitle = specialtyPayload.examType.trim() || "Laudo de Ultrassonografia";
    setTitle(resolvedTitle);
    setExamTitle(specialtyPayload.examType.trim());
    setExamDate(getTodayBahiaIsoDate());
    setClinicalIndication(specialtyPayload.clinicalIndication ?? "");

    const equipAndProbe = [specialtyPayload.equipment, specialtyPayload.probe]
      .filter((v): v is string => v !== null && v !== undefined && v.trim().length > 0)
      .join(" • ");
    setEquipment(equipAndProbe);
    setTechnique(equipAndProbe);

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

    if (isSubmitBlockedByAllergy) {
      setErrorMessage(
        "Confirme ciência do alerta de alergia antes de emitir a prescrição.",
      );
      return;
    }

    if (
      documentType === "MEDICAL_CERTIFICATE" &&
      certificateKind !== "COMPARECIMENTO" &&
      includeCid10 &&
      cid10Code.trim().length === 0
    ) {
      setErrorMessage(
        "Informe o código CID-10 quando a inclusão estiver autorizada pelo paciente (Resolução CFM nº 2.381/2024).",
      );
      return;
    }

    if (isSubmitBlockedByUnverified) {
      setErrorMessage(
        "Alergias e medicações não verificadas. Confirme a ciência do aviso antes de emitir.",
      );
      return;
    }

    setIsSubmitting(true);

    try {
      if (documentType === "PRESCRIPTION") {
        const fresh = await refreshSafetyContext();
        if (fresh === null && !unverifiedAcknowledged) {
          setErrorMessage(
            "Não foi possível verificar alergias e medicações agora. Revise o aviso antes de emitir.",
          );
          return;
        }
        if (fresh !== null) {
          const freshSignature = buildAllergyAlertSignature(
            evaluatePrescriptionSafety({
              prescribedMedications: effectivePrescriptionItems.map((item) => item.medication),
              activeAllergies: fresh.allergies,
              activeMedications: fresh.medications,
            }),
          );
          if (
            freshSignature.length > 0 &&
            (freshSignature !== allergyAlertSignature || !allergyAcknowledged)
          ) {
            setErrorMessage(
              "Há alerta de alergia atualizado. Revise e confirme a ciência antes de emitir.",
            );
            return;
          }
        }
      }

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

      if (documentType === "PRESCRIPTION") {
        payload.prescriptionCategory = prescriptionCategory;
        if (prescriptionCategory === "ANTIMICROBIAL" && continuousUse) {
          payload.continuousUse = true;
        }
        if (effectivePrescriptionItems.length > 0) {
          payload.items = effectivePrescriptionItems;
        }
      }

      if (documentType === "EXAM_REQUEST" && effectiveExams.length > 0) {
        payload.exams = effectiveExams;
      }

      if (documentType === "MEDICAL_CERTIFICATE") {
        payload.certificateKind = certificateKind;
        if (certificateKind === "AFASTAMENTO" || certificateKind === "ACOMPANHAMENTO") {
          const parsedDays = Number.parseInt(daysOff, 10);
          if (Number.isFinite(parsedDays) && parsedDays >= 1) {
            payload.daysOff = parsedDays;
          }
          if (startDate.trim().length > 0) {
            payload.startDate = startDate.trim();
          }
        }
        if (certificateKind === "COMPARECIMENTO" || certificateKind === "ACOMPANHAMENTO") {
          if (attendanceDate.trim().length > 0) {
            payload.attendanceDate = attendanceDate.trim();
          }
          if (startTime.trim().length > 0) {
            payload.startTime = startTime.trim();
          }
          if (endTime.trim().length > 0) {
            payload.endTime = endTime.trim();
          }
        }
        if (certificateKind === "ACOMPANHAMENTO") {
          if (companionName.trim().length > 0) {
            payload.companionName = companionName.trim();
          }
          if (companionCpf.trim().length > 0) {
            payload.companionCpf = companionCpf.trim();
          }
        }
        if (purpose.trim().length > 0) {
          payload.purpose = purpose.trim();
        }
        if (certificateKind !== "COMPARECIMENTO") {
          payload.includeCid10 = includeCid10;
          const trimmedCid = cid10Code.trim().toUpperCase();
          if (includeCid10 && trimmedCid.length > 0) {
            payload.cid10Code = trimmedCid;
          }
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
        if (examDate.trim().length > 0) {
          payload.examDate = examDate.trim();
        }
        if (equipment.trim().length > 0) {
          payload.equipment = equipment.trim();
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

      const response = await apiFetch("/api/v1/documents", {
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
      setContinuousUse(false);
      setAntimicrobialAutoNote(false);
      setExamsList([]);
      setExamInput("");
      setStartDate("");
      setAttendanceDate("");
      setStartTime("");
      setEndTime("");
      setCompanionName("");
      setCompanionCpf("");
      setPurpose("");
      setIncludeCid10(false);
      setExamTitle("");
      setExamDate("");
      setEquipment("");
      setClinicalIndication("");
      setTechnique("");
      setUsgFindings([]);
      setUsgFindingInput("");
      setImpression("");
      setUsgObservations("");
      setSuccessMessage(
        documentType === "EXAM_REQUEST"
          ? "Solicitação emitida e exames adicionados à aba Exames para acompanhamento."
          : "Documento emitido com sucesso e disponível em PDF.",
      );
      await loadDocuments();
      onDocumentCreated?.();
      if (documentType === "PRESCRIPTION") {
        void loadLastPrescription();
      }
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

          {/* Favorite Templates Strip */}
          {templateCategory !== null && (
            <div className="space-y-2 rounded-xl border border-[#C3E7EC] bg-[#F4FAFB]/80 p-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wide text-[#1E7A84]">
                  Modelos Favoritos{templates.length > 0 ? ` (${templates.length})` : ""}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setShowSaveTemplateForm((prev) => !prev);
                    setErrorMessage(null);
                  }}
                  className="rounded-md border border-[#9ED8DF] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#1E7A84] transition-colors hover:bg-[#E6F6F8] hover:text-[#263547]"
                >
                  {showSaveTemplateForm ? "Cancelar" : "Salvar como Modelo"}
                </button>
              </div>

              {showSaveTemplateForm && (
                <div className="flex gap-1.5">
                  <input
                    type="text"
                    maxLength={160}
                    value={templateTitleInput}
                    onChange={(event) => {
                      setTemplateTitleInput(event.target.value);
                    }}
                    onKeyDown={(event) => {
                      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                      if (event.key === "Enter") {
                        event.preventDefault();
                        void handleSaveTemplate();
                      }
                    }}
                    placeholder="Nome do modelo (ex.: Rinite Alérgica Padrão)"
                    className="min-w-0 flex-1 rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
                  />
                  <button
                    type="button"
                    disabled={isSavingTemplate}
                    onClick={() => {
                      void handleSaveTemplate();
                    }}
                    className="shrink-0 rounded-lg bg-[#1E7A84] px-2.5 py-1 text-xs font-semibold text-white hover:bg-[#17626A] disabled:opacity-60"
                  >
                    {isSavingTemplate ? "Salvando..." : "Salvar"}
                  </button>
                </div>
              )}

              {isLoadingTemplates ? (
                <p className="text-[11px] text-[#263547]/65">Carregando modelos...</p>
              ) : templates.length > 0 ? (
                <div className="flex flex-wrap gap-1.5">
                  {templates.map((tpl) => (
                    <span
                      key={tpl.id}
                      className="inline-flex items-center overflow-hidden rounded-lg border border-[#9ED8DF] bg-white text-[11px] font-semibold text-[#263547]"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          handleApplyTemplate(tpl);
                        }}
                        title={`Aplicar modelo "${tpl.title}"`}
                        className="px-2 py-1 text-left transition-colors hover:bg-[#E6F6F8] hover:text-[#1E7A84]"
                      >
                        {tpl.title}
                      </button>
                      <button
                        type="button"
                        disabled={deletingTemplateId === tpl.id}
                        aria-label={`Excluir modelo ${tpl.title}`}
                        title="Excluir modelo"
                        onClick={() => {
                          void handleDeleteTemplate(tpl.id, tpl.title);
                        }}
                        className="border-l border-[#E6F6F8] px-1.5 py-1 text-[#263547]/60 transition-colors hover:bg-red-50 hover:text-red-700 disabled:opacity-50"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              ) : (
                <p className="text-[11px] text-[#263547]/65">
                  Nenhum modelo salvo para este tipo de documento.
                </p>
              )}
            </div>
          )}

          {/* PRESCRIPTION: Structured medication item builder + ANVISA RDC 471/2021 */}
          {documentType === "PRESCRIPTION" && (
            <div className="space-y-2.5 rounded-xl border border-[#C3E7EC] bg-[#F4FAFB] p-3">
              {/* Compact Simple vs Antimicrobial (2 vias) toggle */}
              <div className="space-y-1.5">
                <div className="grid grid-cols-2 gap-1.5 rounded-lg border border-[#C3E7EC] bg-white p-1">
                  <button
                    type="button"
                    onClick={() => {
                      handleSelectPrescriptionCategory("SIMPLE");
                    }}
                    className={`rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
                      prescriptionCategory === "SIMPLE"
                        ? "bg-[#263547] text-white"
                        : "text-[#263547] hover:bg-[#E6F6F8]"
                    }`}
                  >
                    Receituário Simples
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      handleSelectPrescriptionCategory("ANTIMICROBIAL");
                    }}
                    className={`rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
                      prescriptionCategory === "ANTIMICROBIAL"
                        ? "bg-[#1E7A84] text-white"
                        : "text-[#263547] hover:bg-[#E6F6F8]"
                    }`}
                  >
                    Antimicrobiano (2 vias — RDC 471)
                  </button>
                </div>

                {prescriptionCategory === "ANTIMICROBIAL" && (
                  <label className="flex items-center gap-2 rounded-lg border border-[#9ED8DF] bg-[#E6F6F8]/70 px-2.5 py-1.5 text-[11px] font-semibold text-[#263547]">
                    <input
                      type="checkbox"
                      checked={continuousUse}
                      onChange={(event) => {
                        setContinuousUse(event.target.checked);
                      }}
                      className="h-3.5 w-3.5 accent-[#1E7A84]"
                    />
                    <span>Uso Contínuo (validade 90 dias — RDC ANVISA nº 471/2021)</span>
                  </label>
                )}

                {antimicrobialAutoNote && prescriptionCategory === "ANTIMICROBIAL" && (
                  <p
                    role="status"
                    className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] font-medium text-amber-900"
                  >
                    Antimicrobiano detectado — receituário ajustado automaticamente para 2 vias
                    (RDC 471).
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wide text-[#1E7A84]">
                  Medicamentos ({prescriptionItems.length})
                </span>
                {lastPrescription !== null && (
                  <button
                    type="button"
                    onClick={handleRepeatLastPrescription}
                    className="rounded-lg border border-[#9ED8DF] bg-white px-2.5 py-0.5 text-[11px] font-semibold text-[#1E7A84] transition-colors hover:bg-[#E6F6F8] hover:text-[#263547]"
                  >
                    Repetir Última Receita
                  </button>
                )}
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
                          {index + 1}.{" "}
                          {item.usageType === "USO_INTERNO"
                            ? "[Uso Interno] "
                            : item.usageType === "USO_EXTERNO"
                              ? "[Uso Externo] "
                              : ""}
                          {item.medication}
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
                <div className="col-span-2 grid grid-cols-3 gap-2">
                  <div className="col-span-2">
                    <AutocompleteInput<BrMedicationCatalogItem>
                      value={medDraft.medication}
                      onChange={(nextValue) => {
                        setMedDraft((prev) => ({ ...prev, medication: nextValue }));
                      }}
                      items={medicationSuggestions}
                      onSelect={handleSelectMedicationFromCatalog}
                      getSearchText={(item) => item.category}
                      placeholder="Medicamento * (ex.: Dipirona, Amoxicilina...)"
                      ariaLabel="Buscar medicamento no catálogo"
                      className="px-2.5! py-1.5! pr-8! text-xs!"
                      renderOption={(item) => (
                        <div className="flex flex-col gap-0.5">
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="truncate text-xs font-semibold text-[#263547]">
                              {item.name}
                            </span>
                            {item.isAntimicrobial && (
                              <span className="shrink-0 rounded-full border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-800">
                                Antimicrobiano
                              </span>
                            )}
                          </div>
                          <span className="truncate text-[11px] text-[#263547]/65">
                            {item.category}
                          </span>
                        </div>
                      )}
                    />
                  </div>
                  <select
                    aria-label="Tipo de uso do medicamento"
                    value={medDraft.usageType}
                    onChange={(event) => {
                      const val = event.target.value;
                      setMedDraft((prev) => ({
                        ...prev,
                        usageType:
                          val === "USO_INTERNO" || val === "USO_EXTERNO" ? val : "",
                      }));
                    }}
                    className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
                  >
                    <option value="">Tipo de Uso</option>
                    <option value="USO_INTERNO">Uso Interno</option>
                    <option value="USO_EXTERNO">Uso Externo</option>
                  </select>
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
                <div className="min-w-0 flex-1">
                  <AutocompleteInput<BrExamCatalogItem>
                    value={examInput}
                    onChange={setExamInput}
                    items={examSuggestions}
                    onSelect={handleSelectExamFromCatalog}
                    getSearchText={(item) => item.category}
                    placeholder="Buscar exame (ex.: Hemograma, TSH, Glicemia...)"
                    ariaLabel="Buscar exame no catálogo"
                    className="px-2.5! py-1.5! pr-8! text-xs!"
                    renderOption={(item) => (
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate text-xs font-medium text-[#263547]">
                          {item.name}
                        </span>
                        <span className="shrink-0 rounded-full border border-[#9ED8DF] bg-[#E6F6F8] px-1.5 py-0.5 text-[10px] font-semibold text-[#1E7A84]">
                          {item.category}
                        </span>
                      </div>
                    )}
                  />
                </div>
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

          {/* MEDICAL_CERTIFICATE: CFM Res. 2.381/2024 subtype, dates, companion, CID-10 auth */}
          {documentType === "MEDICAL_CERTIFICATE" && (
            <div className="space-y-2.5 rounded-xl border border-[#C3E7EC] bg-[#F4FAFB] p-3">
              <div>
                <label
                  htmlFor="cert-kind"
                  className="mb-1 block text-[11px] font-semibold text-[#263547]"
                >
                  Tipo de Atestado / Declaração (CFM Res. 2.381/2024)
                </label>
                <select
                  id="cert-kind"
                  value={certificateKind}
                  onChange={(event) => {
                    handleSelectCertificateKind(
                      event.target.value as MedicalCertificateKindValue,
                    );
                  }}
                  className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
                >
                  {CERTIFICATE_KIND_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {(certificateKind === "AFASTAMENTO" || certificateKind === "ACOMPANHAMENTO") && (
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
              )}

              {(certificateKind === "COMPARECIMENTO" || certificateKind === "ACOMPANHAMENTO") && (
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label
                      htmlFor="cert-attendance-date"
                      className="mb-1 block text-[11px] font-semibold text-[#263547]"
                    >
                      Data Atendimento
                    </label>
                    <input
                      id="cert-attendance-date"
                      type="date"
                      value={attendanceDate}
                      onChange={(event) => {
                        setAttendanceDate(event.target.value);
                      }}
                      className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2 py-1.5 text-xs text-[#263547]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="cert-start-time"
                      className="mb-1 block text-[11px] font-semibold text-[#263547]"
                    >
                      Horário Início
                    </label>
                    <input
                      id="cert-start-time"
                      type="time"
                      value={startTime}
                      onChange={(event) => {
                        setStartTime(event.target.value);
                      }}
                      className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2 py-1.5 text-xs tabular-nums text-[#263547]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="cert-end-time"
                      className="mb-1 block text-[11px] font-semibold text-[#263547]"
                    >
                      Horário Fim
                    </label>
                    <input
                      id="cert-end-time"
                      type="time"
                      value={endTime}
                      onChange={(event) => {
                        setEndTime(event.target.value);
                      }}
                      className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2 py-1.5 text-xs tabular-nums text-[#263547]"
                    />
                  </div>
                </div>
              )}

              {certificateKind === "ACOMPANHAMENTO" && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label
                      htmlFor="cert-companion-name"
                      className="mb-1 block text-[11px] font-semibold text-[#263547]"
                    >
                      Nome do Acompanhante
                    </label>
                    <input
                      id="cert-companion-name"
                      type="text"
                      value={companionName}
                      onChange={(event) => {
                        setCompanionName(event.target.value);
                      }}
                      placeholder="Nome completo"
                      className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547]"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="cert-companion-cpf"
                      className="mb-1 block text-[11px] font-semibold text-[#263547]"
                    >
                      CPF do Acompanhante
                    </label>
                    <input
                      id="cert-companion-cpf"
                      type="text"
                      value={companionCpf}
                      onChange={(event) => {
                        setCompanionCpf(event.target.value);
                      }}
                      placeholder="000.000.000-00"
                      className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 font-mono text-xs text-[#263547]"
                    />
                  </div>
                </div>
              )}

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

              {certificateKind !== "COMPARECIMENTO" && (
                <>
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
                      Incluir CID-10 com autorização expressa do paciente (Res. CFM nº 2.381/2024)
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
                </>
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

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label
                    htmlFor="usg-exam-date"
                    className="mb-1 block text-[11px] font-semibold text-[#263547]"
                  >
                    Data do Exame
                  </label>
                  <input
                    id="usg-exam-date"
                    type="date"
                    value={examDate}
                    onChange={(event) => {
                      setExamDate(event.target.value);
                    }}
                    className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547]"
                  />
                </div>
                <div>
                  <label
                    htmlFor="usg-equipment"
                    className="mb-1 block text-[11px] font-semibold text-[#263547]"
                  >
                    Equipamento
                  </label>
                  <input
                    id="usg-equipment"
                    type="text"
                    value={equipment}
                    onChange={(event) => {
                      setEquipment(event.target.value);
                    }}
                    placeholder="Ex.: GE Logiq / Transdutor convexo"
                    className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547]"
                  />
                </div>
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
                      if (event.nativeEvent.isComposing || event.keyCode === 229) return;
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

          {/* Live Prescription Safety Alerts (Allergies, Cross-Reactivity & Drug Interactions) */}
          {documentType === "PRESCRIPTION" && safetyAlerts.length > 0 && (
            <div
              role="alert"
              aria-live="polite"
              className="space-y-2"
            >
              {safetyAlerts.map((alert) => {
                const isCritical = alert.severity === "CRITICAL";
                return (
                  <div
                    key={alert.id}
                    className={
                      isCritical
                        ? "flex items-start gap-2 rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-red-900"
                        : "flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-amber-900"
                    }
                  >
                    <svg
                      viewBox="0 0 20 20"
                      fill="none"
                      aria-hidden="true"
                      className={
                        isCritical
                          ? "mt-0.5 h-4 w-4 shrink-0 text-red-700"
                          : "mt-0.5 h-4 w-4 shrink-0 text-amber-700"
                      }
                    >
                      <path
                        d="M10 2.5L18 16.5H2L10 2.5Z"
                        stroke="currentColor"
                        strokeWidth="1.6"
                        strokeLinejoin="round"
                      />
                      <path
                        d="M10 7.5V11.25M10 14H10.01"
                        stroke="currentColor"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                      />
                    </svg>
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-bold leading-snug">{alert.titlePt}</p>
                      <p
                        className={
                          isCritical
                            ? "mt-0.5 text-[11px] leading-snug text-red-900/90"
                            : "mt-0.5 text-[11px] leading-snug text-amber-900/90"
                        }
                      >
                        {alert.messagePt}
                      </p>
                    </div>
                  </div>
                );
              })}

              {hasAllergySafetyAlert && (
                <label className="flex cursor-pointer items-start gap-2 rounded-xl border border-red-300 bg-red-50 px-3 py-2 text-xs font-semibold text-red-950">
                  <input
                    type="checkbox"
                    checked={allergyAcknowledged}
                    onChange={(event) => {
                      setAllergyAcknowledged(event.target.checked);
                    }}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-red-700"
                  />
                  <span className="leading-snug">
                    Ciente do alerta de alergia — manter prescrição sob minha responsabilidade médica
                  </span>
                </label>
              )}
            </div>
          )}

          {documentType === "PRESCRIPTION" && safetyStatus === "loading" && (
            <p role="status" className="text-xs font-semibold text-slate-600">
              Verificando alergias e medicações...
            </p>
          )}

          {documentType === "PRESCRIPTION" && safetyStatus === "failed" && (
            <div
              role="alert"
              className="space-y-2 rounded-xl border border-red-400 bg-red-50 px-3 py-2 text-xs text-red-950"
            >
              <p className="font-bold">
                Segurança NÃO verificada: falha ao carregar alergias e medicações.
              </p>
              <label className="flex cursor-pointer items-start gap-2 font-semibold">
                <input
                  type="checkbox"
                  checked={unverifiedAcknowledged}
                  onChange={(event) => {
                    setUnverifiedAcknowledged(event.target.checked);
                  }}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-red-700"
                />
                <span>Ciente: prescrever sem verificação automática, sob minha responsabilidade</span>
              </label>
              <button
                type="button"
                onClick={() => {
                  void refreshSafetyContext();
                }}
                className="min-h-8 rounded-lg border border-red-400 bg-white px-3 font-semibold"
              >
                Verificar novamente
              </button>
            </div>
          )}

          <button
            type="submit"
            disabled={isSubmitting || isSubmitBlockedByAllergy || isSubmitBlockedByUnverified}
            className="w-full rounded-xl bg-[#263547] px-4 py-2 text-xs font-semibold text-white shadow-xs transition-colors hover:bg-[#1B2735] disabled:cursor-not-allowed disabled:opacity-55"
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
            {documents.map((doc) => {
              const isRevoked = doc.revokedAt !== null;
              const isRevokeOpen = revokingDocId === doc.id;
              const shareState = shareLinksByDocId[doc.id];
              const docTitle = doc.payload.title ?? DOC_TYPE_LABELS[doc.documentType];
              const whatsappHref =
                !isRevoked && shareState !== undefined
                  ? `https://wa.me/?text=${encodeURIComponent(
                      `Olá! Segue o link protegido do seu documento (${docTitle}) da Clínica Chang. Para abrir o PDF, informe os 4 últimos dígitos do seu CPF: ${shareState.url}`,
                    )}`
                  : null;

              return (
                <li
                  key={doc.id}
                  className={
                    isRevoked
                      ? "rounded-xl border border-slate-200 bg-slate-50/80 p-2.5"
                      : "rounded-xl border border-[#C3E7EC] bg-[#F4FAFB]/70 p-2.5"
                  }
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span
                          className={
                            isRevoked
                              ? "inline-flex rounded-full border border-slate-300 bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600"
                              : "inline-flex rounded-full border border-[#9ED8DF] bg-[#E6F6F8] px-2 py-0.5 text-[10px] font-semibold text-[#1E7A84]"
                          }
                        >
                          {DOC_TYPE_LABELS[doc.documentType]}
                        </span>
                        {isRevoked && (
                          <span
                            title={doc.revocationReason ?? "Documento anulado"}
                            className="inline-flex rounded-full border border-slate-300 bg-slate-200/80 px-2 py-0.5 text-[10px] font-semibold text-slate-700"
                          >
                            Anulado
                          </span>
                        )}
                        <span className="text-[10px] tabular-nums text-slate-600">
                          {formatDateTimeBahia(doc.issuedAt)}
                        </span>
                      </div>
                      <p
                        className={
                          isRevoked
                            ? "mt-1 truncate text-xs font-semibold text-slate-600 line-through"
                            : "mt-1 truncate text-xs font-bold text-[#263547]"
                        }
                      >
                        {docTitle}
                      </p>
                      <p className="mt-0.5 font-mono text-[10px] text-slate-600">
                        {doc.verificationCode} •{" "}
                        {doc.releasedForReception ? "Recepção" : "Consultório"}
                      </p>
                      {isRevoked &&
                        doc.revocationReason !== null &&
                        doc.revocationReason !== undefined &&
                        doc.revocationReason.trim().length > 0 && (
                          <p
                            title={doc.revocationReason}
                            className="mt-1 text-[11px] leading-snug text-slate-600"
                          >
                            Motivo da anulação: {doc.revocationReason}
                          </p>
                        )}
                    </div>

                    {!isRevoked && (
                      <div className="flex shrink-0 flex-col items-end gap-1">
                        <a
                          href={`/api/v1/documents/${doc.id}/pdf`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="rounded-lg bg-[#1E7A84] px-2.5 py-1 text-[11px] font-semibold text-white shadow-2xs transition-colors hover:bg-[#17626A]"
                        >
                          Abrir PDF
                        </a>
                        <button
                          type="button"
                          disabled={sharingDocId === doc.id}
                          onClick={() => {
                            void handleShareDocument(doc);
                          }}
                          className="rounded-lg border border-[#9ED8DF] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#1E7A84] transition-colors hover:bg-[#E6F6F8] hover:text-[#263547] disabled:opacity-60"
                        >
                          {sharingDocId === doc.id ? "Gerando..." : "Compartilhar"}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (isRevokeOpen) {
                              setRevokingDocId(null);
                              setRevokeReason("");
                            } else {
                              setRevokingDocId(doc.id);
                              setRevokeReason("");
                              setErrorMessage(null);
                            }
                          }}
                          className="rounded-md px-2 py-0.5 text-[10px] font-semibold text-red-700/85 transition-colors hover:bg-red-50 hover:text-red-800"
                        >
                          {isRevokeOpen ? "Cancelar" : "Anular"}
                        </button>
                      </div>
                    )}
                  </div>

                  {!isRevoked && isRevokeOpen && (
                    <div className="mt-2 space-y-1.5 rounded-lg border border-red-200 bg-red-50/60 p-2">
                      <label
                        htmlFor={`revoke-reason-${doc.id}`}
                        className="block text-[11px] font-semibold text-red-900"
                      >
                        Motivo da anulação
                      </label>
                      <input
                        id={`revoke-reason-${doc.id}`}
                        type="text"
                        minLength={3}
                        maxLength={500}
                        value={revokeReason}
                        onChange={(event) => {
                          setRevokeReason(event.target.value);
                        }}
                        onKeyDown={(event) => {
                          if (event.nativeEvent.isComposing || event.keyCode === 229) return;
                          if (event.key === "Enter" && revokeReason.trim().length >= 3) {
                            event.preventDefault();
                            void handleRevokeDocument(doc);
                          }
                        }}
                        placeholder="Informe o motivo (mín. 3 caracteres)"
                        className="w-full rounded-lg border border-red-200 bg-white px-2.5 py-1.5 text-xs text-[#263547] focus:border-red-500 focus:outline-none focus:ring-2 focus:ring-red-200"
                      />
                      <div className="flex items-center justify-end gap-1.5">
                        <button
                          type="button"
                          disabled={isRevokingDoc}
                          onClick={() => {
                            setRevokingDocId(null);
                            setRevokeReason("");
                          }}
                          className="rounded-md border border-slate-300 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 transition-colors hover:bg-slate-50 disabled:opacity-60"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          disabled={isRevokingDoc || revokeReason.trim().length < 3}
                          onClick={() => {
                            void handleRevokeDocument(doc);
                          }}
                          className="rounded-md bg-red-700 px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-red-800 disabled:opacity-50"
                        >
                          {isRevokingDoc ? "Anulando..." : "Confirmar Anulação"}
                        </button>
                      </div>
                    </div>
                  )}

                  {!isRevoked && shareState !== undefined && whatsappHref !== null && (
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-1.5 rounded-lg border border-[#9ED8DF] bg-white px-2.5 py-1.5">
                      <span className="text-[10px] font-semibold text-[#263547]">
                        Link protegido por CPF pronto
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            void copyShareUrl(doc.id, shareState.url);
                          }}
                          className="rounded-md border border-[#C3E7EC] bg-[#F4FAFB] px-2 py-0.5 text-[10px] font-semibold text-[#263547] hover:bg-[#E6F6F8]"
                        >
                          {shareState.copied ? "Copiado!" : "Copiar link"}
                        </button>
                        <a
                          href={whatsappHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="rounded-md bg-emerald-700 px-2 py-0.5 text-[10px] font-semibold text-white transition-colors hover:bg-emerald-800"
                        >
                          WhatsApp
                        </a>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {/* Compact Collapsible TCLE Consent Terms Section */}
      <section className="border-t border-[#E6F6F8] pt-4">
        <button
          type="button"
          aria-expanded={isConsentsOpen}
          onClick={() => {
            setIsConsentsOpen((prev) => !prev);
          }}
          className="flex w-full items-center justify-between gap-2 rounded-xl border border-[#C3E7EC] bg-[#F4FAFB] px-3 py-2 text-left transition-colors hover:bg-[#E6F6F8]/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E7A84]"
        >
          <span className="flex items-center gap-2">
            <span className="text-xs font-bold text-[#263547]">
              Termos de Consentimento (TCLE)
            </span>
            <span className="inline-flex min-w-5 items-center justify-center rounded-full border border-[#9ED8DF] bg-white px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-[#1E7A84]">
              {consents.length}
            </span>
          </span>
          <svg
            viewBox="0 0 20 20"
            fill="none"
            aria-hidden="true"
            className={`h-4 w-4 shrink-0 text-[#1E7A84] transition-transform duration-150 ${
              isConsentsOpen ? "rotate-180" : ""
            }`}
          >
            <path
              d="M5.5 7.75L10 12.25L14.5 7.75"
              stroke="currentColor"
              strokeWidth="1.75"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>

        {isConsentsOpen && (
          <div className="mt-2.5 space-y-3">
            {consentError !== null && (
              <div
                role="alert"
                className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs font-medium text-red-900"
              >
                {consentError}
              </div>
            )}

            {/* Quick TCLE Creator */}
            <div className="space-y-2 rounded-xl border border-[#C3E7EC] bg-[#F4FAFB]/80 p-3">
              <div>
                <label
                  htmlFor="tcle-template"
                  className="mb-1 block text-[11px] font-semibold text-[#263547]"
                >
                  Modelo de Termo (TCLE)
                </label>
                <select
                  id="tcle-template"
                  value={consentTemplateKey}
                  onChange={(event) => {
                    handleSelectConsentTemplate(
                      event.target.value as MedicalConsentTemplateKey,
                    );
                  }}
                  className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
                >
                  {MEDICAL_TCLE_TEMPLATES.map((tpl) => (
                    <option key={tpl.key} value={tpl.key}>
                      {tpl.specialtyLabelPt} — {tpl.title}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label
                  htmlFor="tcle-title"
                  className="mb-1 block text-[11px] font-semibold text-[#263547]"
                >
                  Título do Termo
                </label>
                <input
                  id="tcle-title"
                  type="text"
                  maxLength={200}
                  value={consentTitle}
                  onChange={(event) => {
                    setConsentTitle(event.target.value);
                  }}
                  placeholder="Título do termo de consentimento"
                  className="w-full rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-1.5 text-xs text-[#263547] focus:border-[#1E7A84] focus:outline-none focus:ring-2 focus:ring-[#9ED8DF]"
                />
              </div>

              <button
                type="button"
                disabled={isCreatingConsent || consentTitle.trim().length < 3}
                onClick={() => {
                  void handleCreateConsent();
                }}
                className="w-full rounded-lg bg-[#1E7A84] px-3 py-1.5 text-xs font-semibold text-white shadow-2xs transition-colors hover:bg-[#17626A] disabled:cursor-not-allowed disabled:opacity-55"
              >
                {isCreatingConsent ? "Gerando link..." : "Gerar Link p/ Assinatura"}
              </button>
            </div>

            {/* Generated Signing Link Banner */}
            {generatedConsentLink !== null && (
              <div className="space-y-2 rounded-xl border border-[#9ED8DF] bg-[#E6F6F8]/65 p-2.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] font-bold text-[#263547]">
                      Link de assinatura pronto
                    </p>
                    <p className="mt-0.5 truncate text-[11px] text-[#263547]/80">
                      {generatedConsentLink.title}
                    </p>
                  </div>
                  <button
                    type="button"
                    aria-label="Fechar link gerado"
                    onClick={() => {
                      setGeneratedConsentLink(null);
                    }}
                    className="shrink-0 rounded px-1.5 py-0.5 text-xs font-semibold text-[#263547]/70 hover:bg-white hover:text-[#263547]"
                  >
                    ×
                  </button>
                </div>

                <p className="truncate rounded-md border border-[#C3E7EC] bg-white px-2 py-1 font-mono text-[10px] text-[#263547]">
                  {generatedConsentLink.url}
                </p>

                <div className="flex flex-wrap items-center gap-1.5">
                  <a
                    href={generatedConsentLink.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-md bg-[#263547] px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-[#1B2735]"
                  >
                    Abrir neste aparelho
                  </a>
                  <button
                    type="button"
                    onClick={() => {
                      void handleCopyConsentLink(generatedConsentLink.url);
                    }}
                    className="rounded-md border border-[#9ED8DF] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#1E7A84] transition-colors hover:bg-[#E6F6F8] hover:text-[#263547]"
                  >
                    {generatedConsentLink.copied ? "Copiado!" : "Copiar Link"}
                  </button>
                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(
                      `Olá! Segue o link para leitura e assinatura digital do termo "${generatedConsentLink.title}" da Clínica Chang: ${generatedConsentLink.url}`,
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-md bg-emerald-700 px-2.5 py-1 text-[11px] font-semibold text-white transition-colors hover:bg-emerald-800"
                  >
                    WhatsApp
                  </a>
                </div>
              </div>
            )}

            {/* Existing Patient Consents List */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wide text-[#1E7A84]">
                  Termos do Paciente ({consents.length})
                </span>
                <button
                  type="button"
                  disabled={isLoadingConsents}
                  onClick={() => {
                    void loadConsents();
                  }}
                  className="rounded-md border border-[#9ED8DF] bg-white px-2 py-0.5 text-[11px] font-semibold text-[#1E7A84] transition-colors hover:bg-[#E6F6F8] hover:text-[#263547] disabled:opacity-55"
                >
                  {isLoadingConsents ? "Atualizando..." : "Atualizar"}
                </button>
              </div>

              {isLoadingConsents && consents.length === 0 ? (
                <p className="text-xs text-[#263547]/70">Carregando termos...</p>
              ) : consents.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#C3E7EC] bg-[#F4FAFB] p-3 text-center text-xs text-[#263547]/75">
                  Nenhum termo de consentimento registrado para este paciente.
                </div>
              ) : (
                <ul className="space-y-1.5">
                  {consents.map((consent) => {
                    const statusMeta = CONSENT_STATUS_META[consent.status];
                    const referenceDate =
                      consent.status === "SIGNED" && consent.signedAt !== null
                        ? consent.signedAt
                        : consent.createdAt;

                    return (
                      <li
                        key={consent.id}
                        className="flex items-start justify-between gap-2 rounded-xl border border-[#C3E7EC] bg-[#F4FAFB]/70 p-2.5"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${statusMeta.className}`}
                            >
                              {statusMeta.label}
                            </span>
                            <span className="text-[10px] tabular-nums text-[#263547]/70">
                              {formatDateTimeBahia(referenceDate)}
                            </span>
                          </div>
                          <p className="mt-1 truncate text-xs font-bold text-[#263547]">
                            {consent.title}
                          </p>
                          {consent.status === "SIGNED" && consent.signerName !== null && (
                            <p className="mt-0.5 truncate text-[11px] text-[#263547]/75">
                              Assinado por {consent.signerName}
                            </p>
                          )}
                        </div>

                        {consent.status === "SIGNED" && (
                          <a
                            href={`/api/v1/consents/${encodeURIComponent(consent.id)}/pdf`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="shrink-0 rounded-lg bg-[#1E7A84] px-2.5 py-1 text-[11px] font-semibold text-white shadow-2xs transition-colors hover:bg-[#17626A]"
                          >
                            PDF Assinado
                          </a>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
