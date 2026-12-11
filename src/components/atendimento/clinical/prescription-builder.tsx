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
import { classifyPrescribedMedication } from "@/lib/catalogs/medication-classification";
import { evaluatePrescriptionSafetyWithReports } from "@/lib/clinical/reported-allergy-safety";
import type { SafetyAllergyInput } from "@/lib/clinical/reported-allergy-safety";
import { groupPrescriptionItems } from "@/lib/documents/prescription-grouping";
import { formRequiredRejection } from "@/lib/documents/prescription-issuance-policy";
import { extractApiErrorMessage } from "./types";
import {
  controlledPrescriptionFormRequiredResponseSchema,
  prescriptionSafetyAckRequiredResponseSchema,
} from "./api-schemas";
import type { ControlledPrescriptionBlockDto, PrescriptionSafetyAlertDto } from "./api-schemas";
import { PrescriptionSafetyDialog } from "./prescription-safety-dialog";
import {
  ControlledPrescriptionBlockedNotice,
  OutOfCatalogNotice,
} from "./controlled-prescription-notices";
import {
  draftFromCatalog,
  draftFromItem,
  EMPTY_PRESCRIPTION_DRAFT,
  isDefaultPrescriptionTitle,
  itemFromDraft,
  prescriptionItemFromRecord,
  readOptionalBoolean,
  readPrescriptionItems,
} from "./prescription-draft";
import type {
  DraftPrescriptionItem,
  PrescriptionCategoryValue,
  PrescriptionItemDraft,
} from "./prescription-draft";
import { PrescriptionGroupingSummary } from "./prescription-grouping-summary";
import { PrescriptionItemForm } from "./prescription-item-form";
import { PrescriptionItemList } from "./prescription-item-list";
import { PrescriptionSafetyStatus } from "./prescription-safety-status";
import type { SafetyContextStatus } from "./prescription-safety-status";
import { useLastPrescription } from "./use-last-prescription";
import { usePrescriptionFavorites } from "./use-prescription-favorites";

/** What `POST /api/v1/documents/prescriptions` answered, as the documents panel relays it. */
export type PostDocumentResult =
  { readonly ok: true } | { readonly ok: false; readonly status: number; readonly json: unknown };

/** What the documents panel needs to know about the prescription being written. */
export interface PrescriptionDraftStatus {
  /** Items added or a medication being typed: work that is never issued automatically. */
  readonly hasUnsavedWork: boolean;
  /** Allergies and medications are not verified yet, so the prescription cannot be issued. */
  readonly isSubmitBlocked: boolean;
  /** How many prescriptions "Emitir" prints now: one per printed form. */
  readonly documentCount: number;
}

export interface PrescriptionTemplateContent {
  readonly items: readonly PrescriptionItemDraft[];
  readonly prescriptionCategory: PrescriptionCategoryValue;
  readonly continuousUse: boolean;
}

export interface PrescriptionBuilderHandle {
  /** The category of the main prescription (the one that carries the general instructions). */
  readonly category: () => PrescriptionCategoryValue;
  readonly templateContent: () => PrescriptionTemplateContent;
  /** Applies a kit: its items are added to the ones already written. */
  readonly applyTemplate: (content: Record<string, unknown>) => void;
  /** Issues every prescription at once with the panel's common fields, handling every refusal. */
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
  /** Posts to `POST /api/v1/documents/prescriptions`. */
  readonly postPrescriptions: (
    payload: Readonly<Record<string, unknown>>,
  ) => Promise<PostDocumentResult>;
  readonly onIssued: (outcome: { readonly documentCount: number }) => Promise<void>;
  /** The main prescription's category changed with the items; the panel may retitle. */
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

const COMMUNICATION_ERROR = "Erro de comunicação ao emitir documento clínico.";

const BLOCKED_ITEMS_ERROR =
  "Há medicamentos que exigem talonário próprio. Registre-os e retire-os da receita para emitir.";

/**
 * The structured prescription: items, kits, live safety evaluation, "Repetir Última Receita",
 * the grouping into one prescription per printed form (RDC 471/2021, Portaria 344/1998) and
 * the server's refusals. Its draft lives here; the panel only hears whether there is one.
 */
export function PrescriptionBuilder({
  ref,
  active,
  encounterId,
  patientId,
  postPrescriptions,
  onIssued,
  onCategoryChange,
  onRepeatBody,
  onError,
  onSuccess,
  onStatusChange,
}: PrescriptionBuilderProps) {
  const [continuousUse, setContinuousUse] = useState(false);
  const [markAsAntimicrobial, setMarkAsAntimicrobial] = useState(false);
  const [items, setItems] = useState<readonly PrescriptionItemDraft[]>([]);
  /** One key per prescription being written: the server replays a repeated request (review I1). */
  const [issuanceKey, setIssuanceKey] = useState(() => crypto.randomUUID());
  const [draft, setDraft] = useState<DraftPrescriptionItem>(EMPTY_PRESCRIPTION_DRAFT);
  /** The list item loaded in the form by "Editar"; "Atualizar item" puts it back in place. */
  const [editingIndex, setEditingIndex] = useState<number | null>(null);
  const [favoriteStatus, setFavoriteStatus] = useState<string | null>(null);
  const [savingFavorite, setSavingFavorite] = useState(false);
  const favorites = usePrescriptionFavorites();
  const { prescription: lastPrescription, reload: reloadLastPrescription } = useLastPrescription(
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

  // A Portaria SVS/MS nº 344/1998 refusal of the server (a substance named in the free text).
  const [serverBlock, setServerBlock] = useState<ControlledPrescriptionBlockDto | null>(null);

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

  // One prescription per printed form, recomputed with the items (the server groups the same way).
  const grouping = useMemo(
    () => groupPrescriptionItems(items, { markAsAntimicrobial }),
    [items, markAsAntimicrobial],
  );
  const mainCategory: PrescriptionCategoryValue = grouping.groups[0]?.category ?? "SIMPLE";
  const clientBlock: ControlledPrescriptionBlockDto | null =
    grouping.blocked.length === 0
      ? null
      : {
          code: "CONTROLLED_PRESCRIPTION_FORM_REQUIRED",
          message: formRequiredRejection(grouping.blocked).message,
          blockedItems: [...grouping.blocked],
        };
  const blockNotice = clientBlock ?? serverBlock;
  const canMarkAsAntimicrobial = items.some((item) => {
    const classification = classifyPrescribedMedication(item.medication, item.catalogId);
    return classification.isUnrecognized;
  });

  const hasUnsavedWork = items.length > 0 || draft.medication.trim().length > 0;
  const isSubmitBlocked =
    active &&
    (safetyStatus === "loading" || (safetyStatus === "failed" && !unverifiedAcknowledged));
  const documentCount = grouping.groups.length;
  useEffect(() => {
    onStatusChange({ hasUnsavedWork, isSubmitBlocked, documentCount });
  }, [hasUnsavedWork, isSubmitBlocked, documentCount, onStatusChange]);
  useEffect(() => {
    if (active) {
      onCategoryChange(mainCategory);
    }
  }, [active, mainCategory, onCategoryChange]);

  /** My favorite for the medication, else the catalog's posology; the category is derived again. */
  function handleSelectFromCatalog(entry: BrMedicationCatalogItem): void {
    const favorite = favorites.favoriteFor(entry.name, entry.id);
    setDraft(
      favorite === null
        ? draftFromCatalog(entry)
        : draftFromItem({ ...favorite, medication: entry.name, catalogId: entry.id }),
    );
  }

  /** The items with the form's item added, or put back in place while editing. */
  function withDraftItem(item: PrescriptionItemDraft): readonly PrescriptionItemDraft[] {
    return editingIndex === null
      ? [...items, item]
      : items.map((current, idx) => (idx === editingIndex ? item : current));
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
    setServerBlock(null);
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
  function effectiveItems():
    { readonly items: readonly PrescriptionItemDraft[] } | { readonly error: string } {
    if (draft.medication.trim().length === 0) {
      return { items };
    }
    const result = itemFromDraft(draft);
    return result.ok ? { items: withDraftItem(result.item) } : { error: result.message };
  }

  /** `Ctrl+Enter` issues the prescription from anywhere in the builder; `Ctrl+Shift+Enter` is the close. */
  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    if (
      event.key === "Enter" &&
      (event.ctrlKey || event.metaKey) &&
      !event.shiftKey &&
      !event.altKey
    ) {
      event.preventDefault();
      if (event.repeat) {
        return; // A held Ctrl+Enter issues once.
      }
      event.currentTarget.closest("form")?.requestSubmit();
    }
  }

  function handleRepeatLastPrescription(): void {
    if (lastPrescription === null) {
      return;
    }
    const clonedItems = lastPrescription.items.flatMap(
      (item) => prescriptionItemFromRecord(item) ?? [],
    );
    setItems(clonedItems);
    clearForm();
    if (lastPrescription.body.length > 0) {
      onRepeatBody(lastPrescription.body);
    }
    onError(null);
    onSuccess(
      `Última receita repetida (${clonedItems.length} ${clonedItems.length === 1 ? "medicamento" : "medicamentos"}).`,
    );
  }

  function reset(): void {
    setIssuanceKey(crypto.randomUUID());
    setItems([]);
    clearForm();
    setContinuousUse(false);
    setMarkAsAntimicrobial(false);
    setServerBlock(null);
  }

  /** Drops items the doctor recorded as prescribed in a VISA talonário. */
  function handleRegistered(itemIndexes: readonly number[]): void {
    const registered = new Set(itemIndexes);
    setItems((prev) => prev.filter((_, idx) => !registered.has(idx)));
    clearForm();
    setServerBlock(null);
    onSuccess("Medicação registrada na lista de medicações do paciente.");
  }

  /** Posts the prescriptions; a 422 refusal opens the dialog or notice that resolves it. */
  async function send(
    payload: Readonly<Record<string, unknown>>,
    sentItems: readonly PrescriptionItemDraft[],
  ): Promise<void> {
    setServerBlock(null);
    const result = await postPrescriptions(payload);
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
        setServerBlock(blocked.data.error);
        return;
      }
      onError(extractApiErrorMessage(result.json, "Não foi possível emitir o documento."));
      return;
    }

    const issuedCount = groupPrescriptionItems(sentItems, {
      body: typeof payload.body === "string" ? payload.body : undefined,
      markAsAntimicrobial,
    }).groups.length;
    setSafetyReview(null);
    reset();
    await onIssued({ documentCount: issuedCount });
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
      onError(
        "Não foi possível verificar alergias e medicações agora. Revise o aviso antes de emitir.",
      );
      return;
    }
    const effective = effectiveItems();
    if ("error" in effective) {
      onError(effective.error);
      return;
    }
    const sentItems = effective.items;
    if (groupPrescriptionItems(sentItems).blocked.length > 0) {
      onError(BLOCKED_ITEMS_ERROR);
      return;
    }
    // The server derives each prescription's category and prints the RCE's own title.
    const { documentType: _documentType, title, ...common } = basePayload;
    const payload: Record<string, unknown> = {
      ...common,
      idempotencyKey: issuanceKey,
      items: sentItems,
    };
    if (typeof title === "string" && !isDefaultPrescriptionTitle(title)) {
      payload.title = title;
    }
    if (continuousUse) {
      payload.continuousUse = true;
    }
    if (markAsAntimicrobial) {
      payload.markAsAntimicrobial = true;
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

  useImperativeHandle(ref, () => ({
    category: () => mainCategory,
    templateContent: () => {
      const effective = effectiveItems();
      return {
        items: "items" in effective ? effective.items : items,
        prescriptionCategory: mainCategory,
        continuousUse,
      };
    },
    applyTemplate: (content) => {
      // A kit adds its items; their classification is derived again, never taken from the kit.
      const kitItems = readPrescriptionItems(content, "items");
      if (kitItems !== null) {
        setItems((prev) => [...prev, ...kitItems]);
        setServerBlock(null);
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
        <div
          onKeyDown={handleKeyDown}
          className="space-y-2.5 rounded-xl border border-neutral-200 bg-neutral-50 p-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wide text-primary-700">
              Medicamentos ({items.length})
            </span>
            {lastPrescription !== null && (
              <button
                type="button"
                onClick={handleRepeatLastPrescription}
                className="rounded-lg border border-primary-300 bg-white px-2.5 py-0.5 text-[11px] font-semibold text-primary-700 transition-colors hover:bg-primary-50 hover:text-neutral-900"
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
          {blockNotice !== null && (
            <ControlledPrescriptionBlockedNotice
              key={blockNotice.message}
              patientId={patientId}
              block={blockNotice}
              items={items}
              onRegistered={handleRegistered}
            />
          )}
          <OutOfCatalogNotice items={items} />
          <PrescriptionGroupingSummary
            groups={grouping.groups}
            continuousUse={continuousUse}
            onContinuousUseChange={setContinuousUse}
            canMarkAsAntimicrobial={canMarkAsAntimicrobial && mainCategory === "SIMPLE"}
            markAsAntimicrobial={markAsAntimicrobial}
            onMarkAsAntimicrobialChange={setMarkAsAntimicrobial}
          />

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
            <p role="status" className="text-[11px] font-semibold text-success-800">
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
