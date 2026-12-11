"use client";

import type { PrescriptionItemDto } from "./api-schemas";

interface PrescriptionItemListProps {
  readonly items: readonly PrescriptionItemDto[];
  readonly onRemove: (index: number) => void;
}

function usageTypePrefix(item: PrescriptionItemDto): string {
  if (item.usageType === "USO_INTERNO") {
    return "[Uso Interno] ";
  }
  return item.usageType === "USO_EXTERNO" ? "[Uso Externo] " : "";
}

/** The medications already added to the prescription, each with its posology and a remove button. */
export function PrescriptionItemList({ items, onRemove }: PrescriptionItemListProps) {
  if (items.length === 0) {
    return null;
  }
  return (
    <ul className="space-y-1.5">
      {items.map((item, index) => (
        <li
          key={`${item.medication}-${index}`}
          className="flex items-start justify-between gap-2 rounded-lg border border-[#C3E7EC] bg-white px-2.5 py-2 text-xs"
        >
          <div className="min-w-0">
            <p className="font-semibold text-[#263547]">
              {index + 1}. {usageTypePrefix(item)}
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
              <p className="mt-0.5 text-[11px] text-slate-500">{item.instructions}</p>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              onRemove(index);
            }}
            className="shrink-0 rounded px-1.5 py-0.5 text-[11px] font-semibold text-red-700 hover:bg-red-50"
          >
            Remover
          </button>
        </li>
      ))}
    </ul>
  );
}
