"use client";

import { COPY_FORWARD_SECTION_LABELS } from "@/lib/clinical/copy-forward";
import type { CopyForwardSectionKey } from "@/lib/clinical/copy-forward";

export interface CopiedSectionsWarningProps {
  /** Sections copied from the last consultation and not edited since. */
  readonly sections: readonly CopyForwardSectionKey[];
}

/**
 * The one copy-forward warning of every signature confirmation (spec 03, D7): lists the copied
 * sections the doctor has not reviewed yet. It warns and never blocks the signature.
 */
export function CopiedSectionsWarning({ sections }: CopiedSectionsWarningProps) {
  if (sections.length === 0) {
    return null;
  }
  return (
    <div
      role="note"
      aria-labelledby="copied-sections-warning-title"
      className="rounded-xl border border-warning-300 bg-warning-50 px-3 py-2 text-xs text-warning-900"
    >
      <p id="copied-sections-warning-title" className="font-semibold">
        Seções copiadas da última consulta sem revisão
      </p>
      <ul className="mt-1 list-disc pl-4">
        {sections.map((key) => (
          <li key={key}>{COPY_FORWARD_SECTION_LABELS[key]}</li>
        ))}
      </ul>
    </div>
  );
}
