"use client";

import { useCallback, useEffect, useImperativeHandle, useMemo, useState } from "react";
import type { Ref } from "react";
import { createPortal } from "react-dom";
import type { BrMedicationCatalogItem } from "@/lib/catalogs/br-clinical-catalogs";
import { fetchPatientSafetyContext, subscribePatientSafetyChanged } from "@/lib/client/patient-safety";
import type { PatientSafetyContext } from "@/lib/client/patient-safety";
import { useLatestRequest } from "@/lib/client/use-latest-request";
import { apiFetch } from "@/lib/client/api-fetch";
import { evaluatePrescriptionSafetyWithReports } from "@/lib/clinical/reported-allergy-safety";
import type { SafetyAllergyInput } from "@/lib/clinical/reported-allergy-safety";
import { extractApiErrorMessage } from "./types";
import {
  clinicalDocumentListResponseSchema,
  controlledPrescriptionFormRequiredResponseSchema,
  prescriptionCategoryMixedResponseSchema,
  prescriptionSafetyAckRequiredResponseSchema,
  UNEXPECTED_RESPONSE_MESSAGE,
} from "./api-schemas";
import type {
  ClinicalDocumentDto,
  ControlledPrescriptionBlockDto,
  PrescriptionCategoryGroupDto,
  PrescriptionItemDto,
  PrescriptionSafetyAlertDto,
} from "./api-schemas";
import { PrescriptionSafetyDialog } from "./prescription-safety-dialog";
import {
  ControlledPrescriptionBlockedNotice,
  OutOfCatalogNotice,
  PrescriptionCategoryPicker,
  PrescriptionSplitNotice,
  suggestedPrescriptionCategory,
} from "./controlled-prescription-notices";
import {
  EMPTY_PRESCRIPTION_DRAFT,
  isPrescriptionCategoryValue,
  readOptionalBoolean,
  readOptionalString,
  readPrescriptionItems,
  toCleanPrescriptionItem,
} from "./prescription-draft";
import type { DraftPrescriptionItem, PrescriptionCategoryValue } from "./prescription-draft";
import { PrescriptionItemForm } from "./prescription-item-form";
import { PrescriptionItemList } from "./prescription-item-list";
import { PrescriptionSafetyStatus } from "./prescription-safety-status";
import type { SafetyContextStatus } from "./prescription-safety-status";

/** What `POST /api/v1/documents` answered, as the documents panel relays it. */
export type PostDocumentResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly status: number; readonly json: unknown };

/** What the documents panel needs to know about the prescription being written. */
export interface PrescriptionDraftStatus {
  /** Items added or a medication being typed: work that is never issued automatically. */
  readonly hasUnsavedWork: boolean;
  /** Allergies and medications are not verified yet, so the prescription cannot be issued. */
  readonly isSubmitBlocked: boolean;
}

export interface PrescriptionTemplateContent {
  readonly items: readonly PrescriptionItemDto[];
  readonly prescriptionCategory: PrescriptionCategoryValue;
  readonly continuousUse: boolean;
}

export interface PrescriptionBuilderHandle {
  readonly category: () => PrescriptionCategoryValue;
  readonly templateContent: () => PrescriptionTemplateContent;
  readonly applyTemplate: (content: Record<string, unknown>) => void;
  /** Adds the prescription to the panel's common fields and issues it, handling every refusal. */
  readonly issue: (basePayload: Readonly<Record<string, unknown>>) => Promise<void>;
  /** Clears the draft (another document was issued). */
  readonly reset: () => void;
  readonly reloadLastPrescription: () => void;
}

interface PrescriptionBuilderProps {
  readonly ref?: Ref<PrescriptionBuilderHandle>;
  /** The prescription is the document type selected; the draft survives while it is not. */
  readonly active: boolean;
  readonly encounterId: string;
  readonly patientId: string;
  readonly postDocument: (payload: Readonly<Record<string, unknown>>) => Promise<PostDocumentResult>;
  readonly onIssued: (outcome: { readonly nextDraftLoaded: boolean }) => Promise<void>;
  /** The doctor (or a split, repeat or queue) chose a category; the panel may retitle. */
  readonly onCategoryChange: (category: PrescriptionCategoryValue) => void;
  /** "Repetir Última Receita" offers the previous general instructions. */
  readonly onRepeatBody: (body: string) => void;
  readonly onError: (message: string | null) => void;
  readonly onSuccess: (message: string | null) => void;
  readonly onStatusChange: (status: PrescriptionDraftStatus) => void;
}

/** A prescription the server refused until its CRITICAL alerts are justified. */
interface PendingSafetyReview {
  readonly payload: Readonly<Record<string, unknown>>;
  readonly items: readonly PrescriptionItemDto[];
  readonly alerts: readonly PrescriptionSafetyAlertDto[];
  readonly message: string;
}

/** A prescription draft waiting to be issued after "Separar em receitas distintas". */
interface QueuedPrescription {
  readonly category: PrescriptionCategoryValue;
  readonly items: readonly PrescriptionItemDto[];
}

const COMMUNICATION_ERROR = "Erro de comunicação ao emitir documento clínico.";

/**
 * The structured prescription: category (RDC 471/2021, Portaria 344/1998), items, live safety
 * evaluation, "Repetir Última Receita" and the server's refusals (critical alerts, controlled
 * forms, mixed categories). Its draft lives here; the panel only hears whether there is one.
 */
export function PrescriptionBuilder({
  ref,
  active,
  encounterId,
  patientId,
  postDocument,
  onIssued,
  onCategoryChange,
  onRepeatBody,
  onError,
  onSuccess,
  onStatusChange,
}: PrescriptionBuilderProps) {
  const [category, setCategory] = useState<PrescriptionCategoryValue>("SIMPLE");
  const [continuousUse, setContinuousUse] = useState(false);
  const [antimicrobialAutoNote, setAntimicrobialAutoNote] = useState(false);
  const [items, setItems] = useState<readonly PrescriptionItemDto[]>([]);
  const [draft, setDraft] = useState<DraftPrescriptionItem>(EMPTY_PRESCRIPTION_DRAFT);
  const [lastPrescription, setLastPrescription] = useState<ClinicalDocumentDto | null>(null);

  const [activeAllergies, setActiveAllergies] = useState<readonly SafetyAllergyInput[]>([]);
  const [activeMedications, setActiveMedications] = useState<readonly string[]>([]);
  const [safetyStatus, setSafetyStatus] = useState<SafetyContextStatus>("loading");
  const [unverifiedAcknowledged, setUnverifiedAcknowledged] = useState(false);
  const [safetyReview, setSafetyReview] = useState<PendingSafetyReview | null>(null);
  const [isOverriding, setIsOverriding] = useState(false);
  const beginSafetyRequest = useLatestRequest();

  // Portaria SVS/MS nº 344/1998 refusals and the split-prescription queue
  const [controlledBlock, setControlledBlock] = useState<{
    readonly block: ControlledPrescriptionBlockDto;
    readonly items: readonly PrescriptionItemDto[];
  } | null>(null);
  const [categorySplit, setCategorySplit] = useState<{
    readonly message: string;
    readonly groups: readonly PrescriptionCategoryGroupDto[];
    readonly items: readonly PrescriptionItemDto[];
  } | null>(null);
  const [queued, setQueued] = useState<readonly QueuedPrescription[]>([]);

  // Switching the document type drops the "switched to antimicrobial" note.
  const [wasActive, setWasActive] = useState(active);
  if (wasActive !== active) {
    setWasActive(active);
    setAntimicrobialAutoNote(false);
  }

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
  }, [refreshSafetyContext, active]);

  const safetyAlerts = useMemo(() => {
    if (!active) {
      return [];
    }
    const prescribedMedications = items.map((item) => item.medication);
    const trimmedDraft = draft.medication.trim();
    if (trimmedDraft.length > 0) {
      prescribedMedications.push(trimmedDraft);
    }
    if (prescribedMedications.length === 0) {
      return [];
    }
    return evaluatePrescriptionSafetyWithReports({
      prescribedMedications,
      activeAllergies,
      activeMedications,
    });
  }, [active, items, draft.medication, activeAllergies, activeMedications]);

  const hasUnsavedWork = items.length > 0 || draft.medication.trim().length > 0;
  const isSubmitBlocked =
    active && (safetyStatus === "loading" || (safetyStatus === "failed" && !unverifiedAcknowledged));
  useEffect(() => {
    onStatusChange({ hasUnsavedWork, isSubmitBlocked });
  }, [hasUnsavedWork, isSubmitBlocked, onStatusChange]);

  const loadLastPrescription = useCallback(async (): Promise<void> => {
    try {
      const response = await apiFetch(
        `/api/v1/documents?patientId=${encodeURIComponent(patientId)}`,
        { method: "GET", credentials: "same-origin", cache: "no-store" },
      );
      if (!response.ok) {
        return;
      }
      const json: unknown = await response.json().catch(() => null);
      const parsed = clinicalDocumentListResponseSchema.safeParse(json);
      if (!parsed.success) {
        onError(UNEXPECTED_RESPONSE_MESSAGE);
        return;
      }
      const validPrescriptions = parsed.data.data
        .filter(
          (doc) =>
            doc.documentType === "PRESCRIPTION" &&
            doc.revokedAt === null &&
            Array.isArray(doc.payload.items) &&
            doc.payload.items.length > 0,
        )
        .sort((a, b) => new Date(b.issuedAt).getTime() - new Date(a.issuedAt).getTime());

      const previousEncounterRx = validPrescriptions.find((doc) => doc.encounterId !== encounterId);
      setLastPrescription(previousEncounterRx ?? validPrescriptions[0] ?? null);
    } catch {
      // Non-blocking previous prescription lookup
    }
  }, [patientId, encounterId, onError]);

  useEffect(() => {
    void loadLastPrescription();
  }, [loadLastPrescription]);

  function selectCategory(nextCategory: PrescriptionCategoryValue): void {
    setCategory(nextCategory);
    if (nextCategory !== "ANTIMICROBIAL") {
      setContinuousUse(false);
      setAntimicrobialAutoNote(false);
    }
    onCategoryChange(nextCategory);
  }

  /** Switches to the category a medication calls for (antimicrobial or controle especial). */
  function applySuggestedCategory(medication: string, catalogId: string | undefined): void {
    const suggested = suggestedPrescriptionCategory(medication, catalogId);
    if (suggested !== null && suggested !== category) {
      selectCategory(suggested);
      setAntimicrobialAutoNote(suggested === "ANTIMICROBIAL");
    }
  }

  function handleSelectFromCatalog(item: BrMedicationCatalogItem): void {
    setDraft((prev) => ({
      ...prev,
      medication: item.name,
      catalogId: item.id,
      dosage: item.defaultDosage,
      route: item.defaultRoute,
      frequency: item.defaultFrequency,
      duration: item.defaultDuration,
      quantity: item.defaultQuantity,
      usageType: item.usageType,
    }));
    applySuggestedCategory(item.name, item.id);
  }

  function handleAddItem(): void {
    if (draft.medication.trim().length === 0) {
      onError("Informe o nome do medicamento antes de adicionar.");
      return;
    }
    onError(null);
    applySuggestedCategory(draft.medication, draft.catalogId);
    setItems((prev) => [...prev, toCleanPrescriptionItem(draft)]);
    setDraft(EMPTY_PRESCRIPTION_DRAFT);
  }

  function effectiveItems(): readonly PrescriptionItemDto[] {
    return draft.medication.trim().length > 0 ? [...items, toCleanPrescriptionItem(draft)] : items;
  }

  function handleRepeatLastPrescription(): void {
    if (lastPrescription === null || lastPrescription.payload.items === undefined) {
      return;
    }
    const clonedItems: PrescriptionItemDto[] = lastPrescription.payload.items.map((item) => ({
      ...item,
    }));
    setItems(clonedItems);
    if (lastPrescription.payload.prescriptionCategory !== undefined) {
      selectCategory(lastPrescription.payload.prescriptionCategory);
    }
    if (lastPrescription.payload.body.trim().length > 0) {
      onRepeatBody(lastPrescription.payload.body);
    }
    onError(null);
    onSuccess(
      `Última receita repetida (${clonedItems.length} ${clonedItems.length === 1 ? "medicamento" : "medicamentos"}).`,
    );
  }

  function reset(): void {
    setItems([]);
    setDraft(EMPTY_PRESCRIPTION_DRAFT);
    setContinuousUse(false);
    setAntimicrobialAutoNote(false);
  }

  /** Posts the prescription; a 422 refusal opens the dialog or notice that resolves it. */
  async function send(
    payload: Readonly<Record<string, unknown>>,
    sentItems: readonly PrescriptionItemDto[],
  ): Promise<void> {
    setControlledBlock(null);
    setCategorySplit(null);
    const result = await postDocument(payload);
    if (!result.ok) {
      const safetyRefusal = prescriptionSafetyAckRequiredResponseSchema.safeParse(result.json);
      if (result.status === 422 && safetyRefusal.success) {
        const { alerts, message } = safetyRefusal.data.error;
        setSafetyReview({ payload, items: sentItems, alerts, message });
        return;
      }
      setSafetyReview(null);
      const blocked = controlledPrescriptionFormRequiredResponseSchema.safeParse(result.json);
      if (result.status === 422 && blocked.success) {
        setControlledBlock({ block: blocked.data.error, items: sentItems });
        return;
      }
      const mixed = prescriptionCategoryMixedResponseSchema.safeParse(result.json);
      if (result.status === 422 && mixed.success) {
        setCategorySplit({ message: mixed.data.error.message, groups: mixed.data.error.groups, items: sentItems });
        return;
      }
      onError(extractApiErrorMessage(result.json, "Não foi possível emitir o documento."));
      return;
    }

    setSafetyReview(null);
    reset();
    const [next, ...later] = queued;
    if (next !== undefined) {
      setQueued(later);
      setItems(next.items);
      selectCategory(next.category);
    }
    await onIssued({ nextDraftLoaded: next !== undefined });
    void loadLastPrescription();
  }

  async function issue(basePayload: Readonly<Record<string, unknown>>): Promise<void> {
    const fresh = await refreshSafetyContext();
    if (fresh === null && !unverifiedAcknowledged) {
      onError("Não foi possível verificar alergias e medicações agora. Revise o aviso antes de emitir.");
      return;
    }
    const sentItems = effectiveItems();
    const payload: Record<string, unknown> = { ...basePayload, prescriptionCategory: category };
    if (category === "ANTIMICROBIAL" && continuousUse) {
      payload.continuousUse = true;
    }
    if (sentItems.length > 0) {
      payload.items = sentItems;
    }
    await send(payload, sentItems);
  }

  async function issueWithSafetyOverride(justification: string): Promise<void> {
    if (safetyReview === null) {
      return;
    }
    const acknowledgedAlertIds = safetyReview.alerts
      .filter((alert) => alert.severity === "CRITICAL")
      .map((alert) => alert.id);
    onError(null);
    setIsOverriding(true);
    try {
      await send(
        { ...safetyReview.payload, safetyOverride: { acknowledgedAlertIds, justification } },
        safetyReview.items,
      );
    } catch {
      setSafetyReview(null);
      onError(COMMUNICATION_ERROR);
    } finally {
      setIsOverriding(false);
    }
  }

  /** One draft per group the server returned; the first stays in the form, the rest queue up. */
  function handleSplit(): void {
    if (categorySplit === null) {
      return;
    }
    const drafts = categorySplit.groups.map((group) => ({
      category: group.category,
      items: group.itemIndexes.flatMap((index) => {
        const item = categorySplit.items[index];
        return item === undefined ? [] : [item];
      }),
    }));
    const [first, ...rest] = drafts;
    setCategorySplit(null);
    if (first === undefined) {
      return;
    }
    setItems(first.items);
    setDraft(EMPTY_PRESCRIPTION_DRAFT);
    selectCategory(first.category);
    setQueued(rest);
    onSuccess(`Receita separada em ${drafts.length}. Emita cada uma em sequência.`);
  }

  useImperativeHandle(ref, () => ({
    category: () => category,
    templateContent: () => ({ items: effectiveItems(), prescriptionCategory: category, continuousUse }),
    applyTemplate: (content) => {
      const savedItems = readPrescriptionItems(content, "items");
      if (savedItems !== null) {
        setItems(savedItems);
      }
      const savedCategory = readOptionalString(content, "prescriptionCategory");
      if (isPrescriptionCategoryValue(savedCategory)) {
        setCategory(savedCategory);
      }
      const savedContinuous = readOptionalBoolean(content, "continuousUse");
      if (savedContinuous !== null) {
        setContinuousUse(savedContinuous);
      }
    },
    issue,
    reset,
    reloadLastPrescription: () => {
      void loadLastPrescription();
    },
  }));

  return (
    <>
      {active && (
        <div className="space-y-2.5 rounded-xl border border-[#C3E7EC] bg-[#F4FAFB] p-3">
          <PrescriptionCategoryPicker
            category={category}
            continuousUse={continuousUse}
            showAntimicrobialAutoNote={antimicrobialAutoNote}
            onSelect={selectCategory}
            onContinuousUseChange={setContinuousUse}
          />

          {controlledBlock !== null && (
            <ControlledPrescriptionBlockedNotice
              key={controlledBlock.block.message}
              patientId={patientId}
              block={controlledBlock.block}
              items={controlledBlock.items}
            />
          )}
          {categorySplit !== null && (
            <PrescriptionSplitNotice message={categorySplit.message} onSplit={handleSplit} />
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wide text-[#1E7A84]">
              Medicamentos ({items.length})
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

          <PrescriptionItemList
            items={items}
            onRemove={(index) => {
              setItems((prev) => prev.filter((_, idx) => idx !== index));
            }}
          />
          <OutOfCatalogNotice items={items} />

          <PrescriptionItemForm
            draft={draft}
            onDraftChange={setDraft}
            onSelectFromCatalog={handleSelectFromCatalog}
            onAdd={handleAddItem}
          />

          <PrescriptionSafetyStatus
            alerts={safetyAlerts}
            status={safetyStatus}
            unverifiedAcknowledged={unverifiedAcknowledged}
            onUnverifiedAcknowledgedChange={setUnverifiedAcknowledged}
            onRetry={() => {
              void refreshSafetyContext();
            }}
          />
        </div>
      )}

      {/* The builder sits inside the panel's form; the dialog has a form of its own. */}
      {safetyReview !== null &&
        createPortal(
          <PrescriptionSafetyDialog
            alerts={safetyReview.alerts}
            message={safetyReview.message}
            busy={isOverriding}
            onCancel={() => {
              setSafetyReview(null);
            }}
            onConfirm={(justification) => {
              void issueWithSafetyOverride(justification);
            }}
          />,
          document.body,
        )}
    </>
  );
}
