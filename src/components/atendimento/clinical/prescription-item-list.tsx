"use client";

import { durationText, PRESCRIPTION_ROUTE_LABELS } from "@/lib/documents/prescription-posology";
import type { PrescriptionItemDraft } from "./prescription-draft";

interface PrescriptionItemListProps {
  readonly items: readonly PrescriptionItemDraft[];
  /** The item loaded in the form, highlighted until it is updated. */
  readonly editingIndex: number | null;
  readonly onEdit: (index: number) => void;
  readonly onRemove: (index: number) => void;
}

function usageTypePrefix(item: PrescriptionItemDraft): string {
  if (item.usageType === "USO_INTERNO") {
    return "[Uso Interno] ";
  }
  return item.usageType === "USO_EXTERNO" ? "[Uso Externo] " : "";
}

function posologyLine(item: PrescriptionItemDraft): string {
  return [
    item.route !== undefined ? PRESCRIPTION_ROUTE_LABELS[item.route] : null,
    item.frequency !== undefined ? `Posologia: ${item.frequency}` : null,
    item.duration?.kind === "DAYS" ? `Duração: ${durationText(item.duration)}` : null,
    item.duration !== undefined && item.duration.kind !== "DAYS"
      ? durationText(item.duration)
      : null,
  ]
    .filter((part): part is string => part !== null)
    .join(" • ");
}

/** The medications already added to the prescription, each with its posology, edit and remove. */
export function PrescriptionItemList({
  items,
  editingIndex,
  onEdit,
  onRemove,
}: PrescriptionItemListProps) {
  if (items.length === 0) {
    return null;
  }
  return (
    <ul className="space-y-1.5">
      {items.map((item, index) => {
        const posology = posologyLine(item);
        return (
          <li
            key={`${item.medication}-${index}`}
            className={`flex items-start justify-between gap-2 rounded-lg border bg-white px-2.5 py-2 text-xs ${
              editingIndex === index
                ? "border-primary-600 ring-2 ring-accent"
                : "border-neutral-200"
            }`}
          >
            <div className="min-w-0">
              <p className="font-semibold text-neutral-900">
                {index + 1}. {usageTypePrefix(item)}
                {item.medication}
                {item.dosage !== undefined ? ` — ${item.dosage}` : ""}
                {item.quantity !== undefined ? ` (${item.quantity})` : ""}
              </p>
              {posology.length > 0 && (
                <p className="mt-0.5 text-[11px] text-neutral-600">{posology}</p>
              )}
              {item.instructions !== undefined && (
                <p className="mt-0.5 text-[11px] text-neutral-500">{item.instructions}</p>
              )}
            </div>
            <div className="flex shrink-0 gap-1">
              <button
                type="button"
                onClick={() => {
                  onEdit(index);
                }}
                className="rounded px-1.5 py-0.5 text-[11px] font-semibold text-primary-700 hover:bg-primary-50"
              >
                Editar
              </button>
              <button
                type="button"
                onClick={() => {
                  onRemove(index);
                }}
                className="rounded px-1.5 py-0.5 text-[11px] font-semibold text-danger-700 hover:bg-danger-50"
              >
                Remover
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
