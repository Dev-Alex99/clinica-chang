import { VITAL_FLAG_LABELS } from "@/lib/clinical/vital-flags";
import type { VitalFlag } from "@/lib/clinical/vital-flags";

/** Altered triage values as small chips: visual cues for the doctor, not clinical alerts. */
export function VitalFlagChips({ flags }: { readonly flags: readonly VitalFlag[] }) {
  if (flags.length === 0) {
    return null;
  }
  return (
    <span
      role="group"
      aria-label="Sinais vitais alterados"
      className="inline-flex flex-wrap items-center gap-1"
    >
      {flags.map((flag) => (
        <span
          key={flag}
          className="rounded-full border border-danger-200 bg-danger-50 px-1.5 py-0.5 text-[10px] font-semibold text-danger-800"
        >
          {VITAL_FLAG_LABELS[flag]}
        </span>
      ))}
    </span>
  );
}
