import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";

interface EntryListProps {
  /** The group's name; the count of entries follows it ("Exames solicitados (2)"). */
  readonly legend: string;
  readonly entries: readonly string[];
  readonly onRemove: (index: number) => void;
  /** The row that adds the next entry. */
  readonly children: ReactNode;
}

/**
 * A numbered list a document is built from (the exams of a pedido, the findings of a laudo):
 * each entry with its "Remover", and the row that adds the next one under it.
 */
export function EntryList({ legend, entries, onRemove, children }: EntryListProps) {
  return (
    <fieldset className="min-w-0 space-y-2">
      <legend className="mb-2 text-sm font-medium text-neutral-800">
        {legend} ({entries.length})
      </legend>
      {entries.length > 0 && (
        <ol className="divide-y divide-neutral-200 rounded-md border border-neutral-200">
          {entries.map((entry, index) => (
            <li
              key={`${entry}-${index}`}
              className="flex items-center justify-between gap-2 py-1 pr-1 pl-3 text-sm text-neutral-900"
            >
              <span className="min-w-0 break-words">
                <span className="text-neutral-600 tabular-nums">{index + 1}.</span> {entry}
              </span>
              <Button
                size="sm"
                variant="ghost"
                aria-label={`Remover ${entry}`}
                onClick={() => {
                  onRemove(index);
                }}
              >
                Remover
              </Button>
            </li>
          ))}
        </ol>
      )}
      {children}
    </fieldset>
  );
}
