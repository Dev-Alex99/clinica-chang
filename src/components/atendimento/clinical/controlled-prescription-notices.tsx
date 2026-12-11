"use client";

import { useState } from "react";
import { CONTROLLED_FORM_LABELS_PT } from "@/lib/catalogs/controlled-substances";
import type { ControlledPrescriptionForm } from "@/lib/catalogs/controlled-substances";
import { classifyPrescribedMedication } from "@/lib/catalogs/medication-classification";
import { apiFetch } from "@/lib/client/api-fetch";
import { notifyPatientSafetyChanged } from "@/lib/client/patient-safety";
import { PRESCRIPTION_ROUTE_LABELS } from "@/lib/documents/prescription-posology";
import type { ControlledPrescriptionBlockDto } from "./api-schemas";
import type { PrescriptionCategoryValue, PrescriptionItemDraft } from "./prescription-draft";
import { extractApiErrorMessage } from "./types";

/** Prescription form notices of the Portaria SVS/MS nº 344/1998 rules (the server decides). */

const CATEGORY_OPTIONS: readonly {
  readonly value: PrescriptionCategoryValue;
  readonly label: string;
  readonly activeClassName: string;
}[] = [
  { value: "SIMPLE", label: "Receituário Simples", activeClassName: "bg-[#263547] text-white" },
  { value: "ANTIMICROBIAL", label: "Antimicrobiano (2 vias — RDC 471)", activeClassName: "bg-[#1E7A84] text-white" },
  {
    value: "CONTROLLED_SPECIAL",
    label: "Controle Especial (2 vias — Portaria 344)",
    activeClassName: "bg-[#7A3E1E] text-white",
  },
];

interface PrescriptionCategoryPickerProps {
  readonly category: PrescriptionCategoryValue;
  readonly continuousUse: boolean;
  readonly showAntimicrobialAutoNote: boolean;
  readonly onSelect: (category: PrescriptionCategoryValue) => void;
  readonly onContinuousUseChange: (continuousUse: boolean) => void;
}

/** Simple, antimicrobial (RDC 471/2021) or controle especial (Portaria 344/1998) prescription. */
export function PrescriptionCategoryPicker({
  category,
  continuousUse,
  showAntimicrobialAutoNote,
  onSelect,
  onContinuousUseChange,
}: PrescriptionCategoryPickerProps) {
  return (
    <div className="space-y-1.5">
      <div className="grid grid-cols-3 gap-1.5 rounded-lg border border-[#C3E7EC] bg-white p-1">
        {CATEGORY_OPTIONS.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={category === option.value}
            onClick={() => {
              onSelect(option.value);
            }}
            className={`rounded-md px-2 py-1 text-[11px] font-semibold transition-colors ${
              category === option.value ? option.activeClassName : "text-[#263547] hover:bg-[#E6F6F8]"
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>

      {category === "ANTIMICROBIAL" && (
        <label className="flex items-center gap-2 rounded-lg border border-[#9ED8DF] bg-[#E6F6F8]/70 px-2.5 py-1.5 text-[11px] font-semibold text-[#263547]">
          <input
            type="checkbox"
            checked={continuousUse}
            onChange={(event) => {
              onContinuousUseChange(event.target.checked);
            }}
            className="h-3.5 w-3.5 accent-[#1E7A84]"
          />
          <span>Uso Contínuo (validade 90 dias — RDC ANVISA nº 471/2021)</span>
        </label>
      )}

      {category === "CONTROLLED_SPECIAL" && (
        <p className="rounded-lg border border-[#E8C9B5] bg-[#FBF3EE] px-2.5 py-1.5 text-[11px] font-medium text-[#5A2D14]">
          Somente medicamentos das listas C1 e C5, com quantidade e duração de até 60 dias. Exige o
          endereço completo do paciente e o telefone da clínica.
        </p>
      )}

      {showAntimicrobialAutoNote && category === "ANTIMICROBIAL" && (
        <p
          role="status"
          className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] font-medium text-amber-900"
        >
          Antimicrobiano detectado — receituário ajustado automaticamente para 2 vias (RDC 471).
        </p>
      )}
    </div>
  );
}

/** The category a medication calls for, from the catalog and the known controlled and antimicrobial DCBs. */
export function suggestedPrescriptionCategory(
  medication: string,
  catalogId: string | undefined,
): PrescriptionCategoryValue | null {
  const classification = classifyPrescribedMedication(medication, catalogId);
  if (classification.controlled?.requiredForm === "RECEITA_CONTROLE_ESPECIAL") {
    return "CONTROLLED_SPECIAL";
  }
  return classification.isAntimicrobial ? "ANTIMICROBIAL" : null;
}

export const OUT_OF_CATALOG_WARNING =
  "Medicamento fora do catálogo: verifique se é sujeito a controle especial (Portaria 344/98).";

/** Items neither in the catalog nor naming a known controlled or antimicrobial substance. */
export function OutOfCatalogNotice({ items }: { readonly items: readonly PrescriptionItemDraft[] }) {
  const unrecognized = items
    .filter((item) => classifyPrescribedMedication(item.medication, item.catalogId).isUnrecognized)
    .map((item) => item.medication);
  if (unrecognized.length === 0) {
    return null;
  }
  return (
    <p
      role="status"
      className="rounded-lg border border-amber-300 bg-amber-50 px-2.5 py-1.5 text-[11px] font-medium text-amber-900"
    >
      {OUT_OF_CATALOG_WARNING} ({unrecognized.join(", ")})
    </p>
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
}

/** The server refused to print a medication that needs a VISA talonário; offers to record it. */
export function ControlledPrescriptionBlockedNotice({
  patientId,
  block,
  items,
}: ControlledPrescriptionBlockedNoticeProps) {
  const [status, setStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [error, setError] = useState<string | null>(null);

  async function registerInPatientList(): Promise<void> {
    setStatus("saving");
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
          setError(extractApiErrorMessage(json, "Não foi possível registrar a medicação na lista do paciente."));
          setStatus("idle");
          return;
        }
      }
      notifyPatientSafetyChanged();
      setStatus("saved");
    } catch {
      setError("Erro de comunicação ao registrar a medicação.");
      setStatus("idle");
    }
  }

  return (
    <div
      role="alert"
      aria-label="Receita bloqueada pela Portaria 344"
      className="space-y-2 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-xs text-red-900"
    >
      <p className="font-medium">{block.message}</p>
      {status === "saved" ? (
        <p role="status" className="font-semibold text-emerald-800">
          Medicação registrada na lista de medicações do paciente.
        </p>
      ) : (
        <button
          type="button"
          disabled={status === "saving"}
          onClick={() => {
            void registerInPatientList();
          }}
          className="rounded-lg border border-red-400 bg-white px-2.5 py-1 text-[11px] font-semibold text-red-800 transition-colors hover:bg-red-100 disabled:opacity-60"
        >
          Registrar medicação prescrita em talonário
        </button>
      )}
      {error !== null && <p className="font-semibold">{error}</p>}
    </div>
  );
}

interface PrescriptionSplitNoticeProps {
  readonly message: string;
  readonly onSplit: () => void;
}

/** Controlled items were mixed with others; one click splits them into separate drafts. */
export function PrescriptionSplitNotice({ message, onSplit }: PrescriptionSplitNoticeProps) {
  return (
    <div
      role="alert"
      aria-label="Receita precisa ser separada"
      className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900"
    >
      <p className="font-medium">{message}</p>
      <button
        type="button"
        onClick={onSplit}
        className="rounded-lg border border-amber-400 bg-white px-2.5 py-1 text-[11px] font-semibold text-amber-900 transition-colors hover:bg-amber-100"
      >
        Separar em receitas distintas
      </button>
    </div>
  );
}
