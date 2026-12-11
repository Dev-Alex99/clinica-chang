"use client";

import { useCallback, useEffect, useImperativeHandle, useMemo, useState } from "react";
import type { KeyboardEvent, Ref } from "react";
import { createPortal } from "react-dom";
import type { BrMedicationCatalogItem } from "@/lib/catalogs/br-clinical-catalogs";
import {
  fetchPatientSafetyContext,
  notifyPatientSafetyChanged,
  subscribePatientSafetyChanged,
} from "@/lib/client/patient-safety";
import type { PatientSafetyContext } from "@/lib/client/patient-safety";
import { useLatestRequest } from "@/lib/client/use-latest-request";
import { evaluatePrescriptionSafetyWithReports } from "@/lib/clinical/reported-allergy-safety";
import type { SafetyAllergyInput } from "@/lib/clinical/reported-allergy-safety";
import { extractApiErrorMessage } from "./types";
import {
  controlledPrescriptionFormRequiredResponseSchema,
  prescriptionCategoryMixedResponseSchema,
  prescriptionSafetyAckRequiredResponseSchema,
} from "./api-schemas";
import type {
  ControlledPrescriptionBlockDto,
  PrescriptionCategoryGroupDto,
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
  draftFromCatalog,
  draftFromItem,
  EMPTY_PRESCRIPTION_DRAFT,
  isPrescriptionCategoryValue,
  itemFromDraft,
  prescriptionItemFromRecord,
  readOptionalBoolean,
  readOptionalString,
  readPrescriptionItems,
} from "./prescription-draft";
import type { DraftPrescriptionItem, PrescriptionCategoryValue, PrescriptionItemDraft } from "./prescription-draft";
import { PrescriptionItemForm } from "./prescription-item-form";
import { PrescriptionItemList } from "./prescription-item-list";
import { PrescriptionSafetyStatus } from "./prescription-safety-status";
import type { SafetyContextStatus } from "./prescription-safety-status";
import { useLastPrescription } from "./use-last-prescription";
import { usePrescriptionFavorites } from "./use-prescription-favorites";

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
  readonly items: readonly PrescriptionItemDraft[];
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
  /** A prescription was issued or revoked: reloads the last one and the medications in use. */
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
  readonly items: readonly PrescriptionItemDraft[];
  readonly alerts: readonly PrescriptionSafetyAlertDto[];
  readonly message: string;
}

/** A prescription draft waiting to be issued after "Separar em receitas distintas". */
interface QueuedPrescription {
  readonly category: PrescriptionCategoryValue;
  readonly items: readonly PrescriptionItemDraft[];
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
  const [items, setItems] = useState<readonly PrescriptionItemDraft[]>([]);
  const [draft, setDraft] = useState<DraftPrescriptionItem>(EMPTY_PRESCRIPTION_DRAFT);
  /** The list item loaded in the form by "Editar"; "Atualizar item" puts it back in place. */
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [favoriteStatus, setFavoriteStatus] = useState<string | null>(null);
  const [savingFavorite, setSavingFavorite] = useState(false);
  const favorites = usePrescriptionFavorites();
  const { document: lastPrescription, reload: reloadLastPrescription } = useLastPrescription(
    patientId,
    encounterId,
    onError,
  );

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
    readonly items: readonly PrescriptionItemDraft[];
  } | null>(null);
  const [categorySplit, setCategorySplit] = useState<{
    readonly message: string;
    readonly groups: readonly PrescriptionCategoryGroupDto[];
    readonly items: readonly PrescriptionItemDraft[];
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

  /** My favorite for the medication, else the catalog's posology; the category is derived again. */
  function handleSelectFromCatalog(entry: BrMedicationCatalogItem): void {
    const favorite = favorites.favoriteFor(entry.name, entry.id);
    setDraft(
      favorite === null
        ? draftFromCatalog(entry)
        : draftFromItem({ ...favorite, medication: entry.name, catalogId: entry.id }),
    );
    applySuggestedCategory(entry.name, entry.id);
  }

  /** The items with the form's item added, or put back in place while editing. */
  function withDraftItem(item: PrescriptionItemDraft): readonly PrescriptionItemDraft[] {
    return editingIndex === null ? [...items, item] : items.map((current, idx) => (idx === editingIndex ? item : current));
  }

  function clearForm(): void {
    setDraft(EMPTY_PRESCRIPTION_DRAFT);
    setEditingIndex(null);
  }

  function handleSubmitItem(): void {
    const result = itemFromDraft(draft);
    if (!result.ok) {
      onError(result.message);
      return;
    }
    onError(null);
    applySuggestedCategory(result.item.medication, result.item.catalogId);
    setItems(withDraftItem(result.item));
    clearForm();
  }

  function handleEdit(index: number): void {
    const item = items[index];
    if (item !== undefined) {
      setDraft(draftFromItem(item));
      setEditingIndex(index);
    }
  }

  async function handleSaveFavorite(): Promise<void> {
    const result = itemFromDraft(draft);
    if (!result.ok) {
      onError(result.message);
      return;
    }
    setSavingFavorite(true);
    const saved = await favorites.save(result.item);
    setSavingFavorite(false);
    if (saved.ok) {
      onError(null);
      setFavoriteStatus(`Favorito salvo: ${result.item.medication}.`);
    } else {
      onError(saved.message);
    }
  }

  /** What would be issued now: the list plus the item still in the form, or why it cannot be. */
  function effectiveItems(): { readonly items: readonly PrescriptionItemDraft[] } | { readonly error: string } {
    if (draft.medication.trim().length === 0) {
      return { items };
    }
    const result = itemFromDraft(draft);
    return result.ok ? { items: withDraftItem(result.item) } : { error: result.message };
  }

  /** `Ctrl+Enter` issues the prescription from anywhere in the builder. */
  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      event.currentTarget.closest("form")?.requestSubmit();
    }
  }

  function handleRepeatLastPrescription(): void {
    if (lastPrescription === null || lastPrescription.payload.items === undefined) {
      return;
    }
    const clonedItems = lastPrescription.payload.items.flatMap((item) => prescriptionItemFromRecord(item) ?? []);
    setItems(clonedItems);
    clearForm();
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
    clearForm();
    setContinuousUse(false);
    setAntimicrobialAutoNote(false);
  }

  /** Posts the prescription; a 422 refusal opens the dialog or notice that resolves it. */
  async function send(
    payload: Readonly<Record<string, unknown>>,
    sentItems: readonly PrescriptionItemDraft[],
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
    prescriptionsChanged();
  }

  /** Issuing or revoking a prescription changes the medications in use (spec 03, D9). */
  function prescriptionsChanged(): void {
    reloadLastPrescription();
    notifyPatientSafetyChanged();
  }

  async function issue(basePayload: Readonly<Record<string, unknown>>): Promise<void> {
    const fresh = await refreshSafetyContext();
    if (fresh === null && !unverifiedAcknowledged) {
      onError("Não foi possível verificar alergias e medicações agora. Revise o aviso antes de emitir.");
      return;
    }
    const effective = effectiveItems();
    if ("error" in effective) {
      onError(effective.error);
      return;
    }
    const sentItems = effective.items;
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
    clearForm();
    selectCategory(first.category);
    setQueued(rest);
    onSuccess(`Receita separada em ${drafts.length}. Emita cada uma em sequência.`);
  }

  useImperativeHandle(ref, () => ({
    category: () => category,
    templateContent: () => {
      const effective = effectiveItems();
      return { items: "items" in effective ? effective.items : items, prescriptionCategory: category, continuousUse };
    },
    applyTemplate: (content) => {
      const savedItems = readPrescriptionItems(content, "items");
      if (savedItems !== null) {
        setItems(savedItems);
        clearForm();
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
    reloadLastPrescription: prescriptionsChanged,
  }));

  return (
    <>
      {active && (
        <div onKeyDown={handleKeyDown} className="space-y-2.5 rounded-xl border border-[#C3E7EC] bg-[#F4FAFB] p-3">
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
            editingIndex={editingIndex}
            onEdit={handleEdit}
            onRemove={(index) => {
              setItems((prev) => prev.filter((_, idx) => idx !== index));
              if (editingIndex !== null) {
                clearForm();
              }
            }}
          />
          <OutOfCatalogNotice items={items} />

          <PrescriptionItemForm
            draft={draft}
            onDraftChange={setDraft}
            onSelectFromCatalog={handleSelectFromCatalog}
            onSubmitItem={handleSubmitItem}
            editing={editingIndex !== null}
            onCancelEdit={clearForm}
            savingFavorite={savingFavorite}
            onSaveFavorite={() => {
              void handleSaveFavorite();
            }}
          />
          {favoriteStatus !== null && (
            <p role="status" className="text-[11px] font-semibold text-emerald-800">
              {favoriteStatus}
            </p>
          )}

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
