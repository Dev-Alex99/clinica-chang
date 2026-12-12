import { UserIcon } from "@/components/ui/icons";
import { PriorityStarIcon } from "./patient-panel-icons";

const PILL = "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium";

/**
 * The age and what it means at the front desk: legal priority from 60 (and the 80+ priority
 * within it, Lei 13.466/2017) and the guardian a minor needs. Icon and words, never colour alone.
 */
export function LegalAgeBadges({ age }: { readonly age: number }) {
  return (
    <>
      <span className={`${PILL} border-neutral-200 bg-neutral-50 tabular-nums text-neutral-700`}>
        {age} {age === 1 ? "ano" : "anos"}
      </span>
      {age >= 60 ? (
        <span className={`${PILL} border-warning-border bg-warning-bg text-warning-text`}>
          <PriorityStarIcon />
          {age >= 80 ? "Prioridade 80+" : "Prioridade 60+"}
        </span>
      ) : null}
      {age < 18 ? (
        <span className={`${PILL} border-info-border bg-info-bg text-info-text`}>
          <UserIcon size="sm" />
          Menor de idade
        </span>
      ) : null}
    </>
  );
}
