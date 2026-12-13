"use client";

import { durationText, PRESCRIPTION_ROUTE_LABELS } from "@/lib/documents/prescription-posology";
import { Button } from "@/components/ui/button";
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
    <ol className="divide-y divide-neutral-200 rounded-md border border-neutral-200">
      {items.map((item, index) => {
        const posology = posologyLine(item);
        return (
          <li
            key={`${item.medication}-${index}`}
            aria-current={editingIndex === index ? "true" : undefined}
            className="flex items-start justify-between gap-2 py-2 pr-1 pl-3 text-sm aria-[current=true]:bg-primary-50"
          >
            <div className="min-w-0">
              <p className="font-medium text-neutral-900">
                <span className="text-neutral-600 tabular-nums">{index + 1}.</span>{" "}
                {usageTypePrefix(item)}
                {item.medication}
                {item.dosage !== undefined ? ` — ${item.dosage}` : ""}
                {item.quantity !== undefined ? ` (${item.quantity})` : ""}
              </p>
              {posology.length > 0 && <p className="mt-0.5 text-xs text-neutral-700">{posology}</p>}
              {item.instructions !== undefined && (
                <p className="mt-0.5 text-xs text-neutral-600">{item.instructions}</p>
              )}
            </div>
            <div className="flex shrink-0 gap-1">
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  onEdit(index);
                }}
              >
                Editar
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  onRemove(index);
                }}
              >
                Remover
              </Button>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
