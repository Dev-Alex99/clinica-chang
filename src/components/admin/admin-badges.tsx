import type { ReactNode } from "react";
import { CheckCircleIcon, XCircleIcon } from "@/components/ui/icons";

/** "Ativo"/"Inativo" (or the feminine form) of a user, room or specialty: icon and word. */
export function ActiveBadge({
  active,
  feminine = false,
}: {
  readonly active: boolean;
  readonly feminine?: boolean;
}) {
  const label = active ? (feminine ? "Ativa" : "Ativo") : feminine ? "Inativa" : "Inativo";
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap ${
        active
          ? "border-success-border bg-success-bg text-success-text"
          : "border-neutral-200 bg-neutral-100 text-neutral-700"
      }`}
    >
      {active ? <CheckCircleIcon size="sm" /> : <XCircleIcon size="sm" />}
      {label}
    </span>
  );
}

/** A quiet pill for a category (a council registry, a record type, a room code). */
export function TagBadge({
  children,
  tone = "neutral",
}: {
  readonly children: ReactNode;
  readonly tone?: "neutral" | "psychology";
}) {
  return (
    <span
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap tabular-nums ${
        tone === "psychology"
          ? "border-accent-200 bg-accent-50 text-accent-800"
          : "border-neutral-200 bg-neutral-100 text-neutral-700"
      }`}
    >
      {children}
    </span>
  );
}
