"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/ui/inline-alert";
import { CONTROLLED_FORM_LABELS_PT } from "@/lib/catalogs/controlled-substances";
import type { ControlledPrescriptionForm } from "@/lib/catalogs/controlled-substances";
import { classifyPrescribedMedication } from "@/lib/catalogs/medication-classification";
import { apiFetch } from "@/lib/client/api-fetch";
import { notifyPatientSafetyChanged } from "@/lib/client/patient-safety";
import { PRESCRIPTION_ROUTE_LABELS } from "@/lib/documents/prescription-posology";
import type { ControlledPrescriptionBlockDto } from "./api-schemas";
import type { PrescriptionItemDraft } from "./prescription-draft";
import { extractApiErrorMessage } from "./types";

/** Prescription form notices of the Portaria SVS/MS nº 344/1998 rules (the server decides). */

export const OUT_OF_CATALOG_WARNING =
  "Medicamento fora do catálogo: verifique se é sujeito a controle especial (Portaria 344/98).";

/** Items neither in the catalog nor naming a known controlled or antimicrobial substance. */
export function OutOfCatalogNotice({
  items,
}: {
  readonly items: readonly PrescriptionItemDraft[];
}) {
  const unrecognized = items
    .filter((item) => classifyPrescribedMedication(item.medication, item.catalogId).isUnrecognized)
    .map((item) => item.medication);
  if (unrecognized.length === 0) {
    return null;
  }
  return (
    <InlineAlert tone="warning">
      {OUT_OF_CATALOG_WARNING} ({unrecognized.join(", ")})
    </InlineAlert>
  );
}

function talonarioNote(form: ControlledPrescriptionForm): string {
  return form === "NOT_SUPPORTED"
    ? "Prescrito em receituário próprio (talonário físico)"
    : `Prescrito em ${CONTROLLED_FORM_LABELS_PT[form]} (talonário físico)`;
}

interface ControlledPrescriptionBlockedNoticeProps {
  readonly patientId: string;
  readonly block: ControlledPrescriptionBlockDto;
  /** The items as submitted, so the registered medication keeps its dose and posology. */
  readonly items: readonly PrescriptionItemDraft[];
  /** The blocked medications are in the patient's list now; the prescription drops them. */
  readonly onRegistered: (itemIndexes: readonly number[]) => void;
}

/** A medication that needs a VISA talonário is never printed; offers to record it instead. */
export function ControlledPrescriptionBlockedNotice({
  patientId,
  block,
  items,
  onRegistered,
}: ControlledPrescriptionBlockedNoticeProps) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function registerInPatientList(): Promise<void> {
    setSaving(true);
    setError(null);
    try {
      for (const blocked of block.blockedItems) {
        const item = items[blocked.itemIndex];
        const response = await apiFetch(`/api/v1/patients/${patientId}/medications`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            medicationName: blocked.medication,
            ...(item?.dosage !== undefined ? { dosage: item.dosage } : {}),
            ...(item?.frequency !== undefined ? { frequency: item.frequency } : {}),
            ...(item?.route !== undefined ? { route: PRESCRIPTION_ROUTE_LABELS[item.route] } : {}),
            isContinuous: true,
            notes: talonarioNote(blocked.requiredForm),
          }),
        });
        if (!response.ok) {
          const json: unknown = await response.json().catch(() => null);
          setError(
            extractApiErrorMessage(
              json,
              "Não foi possível registrar a medicação na lista do paciente.",
            ),
          );
          setSaving(false);
          return;
        }
      }
      notifyPatientSafetyChanged();
      onRegistered(
        block.blockedItems.map((blocked) => blocked.itemIndex).filter((index) => index >= 0),
      );
    } catch {
      setError("Erro de comunicação ao registrar a medicação.");
      setSaving(false);
    }
  }

  return (
    <section aria-label="Receita bloqueada pela Portaria 344">
      <InlineAlert tone="error" title="Receita bloqueada (Portaria 344/98)">
        <p>{block.message}</p>
        <div className="mt-2">
          <Button
            size="sm"
            variant="secondary"
            loading={saving}
            onClick={() => {
              void registerInPatientList();
            }}
          >
            Registrar medicação prescrita em talonário
          </Button>
        </div>
        {error !== null && <p className="mt-2 font-semibold">{error}</p>}
      </InlineAlert>
    </section>
  );
}
