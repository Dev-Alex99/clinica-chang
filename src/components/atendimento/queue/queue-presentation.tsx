/** Badges and time formats shared by the doctor's queue sections. */
import type { EncounterPriority } from "../doctor-queue-schemas";

const BAHIA_TIMEZONE = "America/Bahia";

export const PRIORITY_META: Record<
  EncounterPriority,
  { readonly label: string; readonly badgeClass: string; readonly iconLabel: string }
> = {
  URGENT: {
    label: "Urgência",
    badgeClass: "bg-danger-50 text-danger-800 ring-1 ring-inset ring-danger-200",
    iconLabel: "Prioridade de urgência",
  },
  PRIORITY_LEGAL: {
    label: "Prioritário (Lei)",
    badgeClass: "bg-warning-50 text-warning-800 ring-1 ring-inset ring-warning-200",
    iconLabel: "Prioridade legal",
  },
  NORMAL: {
    label: "Normal",
    badgeClass: "bg-neutral-100 text-neutral-700 ring-1 ring-inset ring-neutral-200",
    iconLabel: "Atendimento normal",
  },
};

export const COMPLETED_STATUS_META: Record<
  "FINISHED" | "NO_SHOW" | "CANCELLED",
  { readonly label: string; readonly badgeClass: string }
> = {
  FINISHED: {
    label: "Finalizado",
    badgeClass: "bg-success-50 text-success-800 ring-1 ring-inset ring-success-200",
  },
  NO_SHOW: {
    label: "Não Compareceu",
    badgeClass: "bg-warning-50 text-warning-800 ring-1 ring-inset ring-warning-200",
  },
  CANCELLED: {
    label: "Cancelado",
    badgeClass: "bg-neutral-100 text-neutral-600 ring-1 ring-inset ring-neutral-200",
  },
};

export function formatBahiaTime(isoTimestamp: string): string {
  const date = new Date(isoTimestamp);
  if (Number.isNaN(date.getTime())) {
    return "--:--";
  }
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: BAHIA_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function formatBahiaTodayLabel(nowMs: number): string {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: BAHIA_TIMEZONE,
    weekday: "long",
    day: "2-digit",
    month: "long",
  }).format(new Date(nowMs));
}

export function computeElapsedMinutes(isoTimestamp: string, nowMs: number): number {
  const timestampMs = new Date(isoTimestamp).getTime();
  if (Number.isNaN(timestampMs)) {
    return 0;
  }
  return Math.max(0, Math.floor((nowMs - timestampMs) / 60_000));
}

export function formatWaitDuration(minutes: number): string {
  if (minutes < 1) {
    return "agora mesmo";
  }
  if (minutes < 60) {
    return `há ${minutes} min`;
  }
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  if (remainingMinutes === 0) {
    return `há ${hours}h`;
  }
  return `há ${hours}h ${remainingMinutes}min`;
}

export function getWaitBadgeClass(minutes: number): string {
  if (minutes >= 30) {
    return "bg-danger-50 text-danger-700 ring-1 ring-inset ring-danger-200";
  }
  if (minutes >= 15) {
    return "bg-warning-50 text-warning-700 ring-1 ring-inset ring-warning-200";
  }
  return "bg-success-50 text-success-700 ring-1 ring-inset ring-success-200";
}

export function PriorityBadge({ priority }: { readonly priority: EncounterPriority }) {
  const meta = PRIORITY_META[priority];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-semibold ${meta.badgeClass}`}
      aria-label={meta.iconLabel}
    >
      {priority === "URGENT" ? (
        <svg
          className="h-3.5 w-3.5 shrink-0"
          viewBox="0 0 20 20"
          fill="currentColor"
          aria-hidden="true"
        >
          <path
            fillRule="evenodd"
            d="M8.485 2.495c.673-1.167 2.357-1.167 3.03 0l6.28 10.875c.673 1.167-.17 2.625-1.516 2.625H3.72c-1.347 0-2.189-1.458-1.515-2.625L8.485 2.495ZM10 6a.75.75 0 0 1 .75.75v3.5a.75.75 0 0 1-1.5 0v-3.5A.75.75 0 0 1 10 6Zm0 9a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z"
            clipRule="evenodd"
          />
        </svg>
      ) : priority === "PRIORITY_LEGAL" ? (
        <svg
          className="h-3.5 w-3.5 shrink-0"
          viewBox="0 0 20 20"
          fill="currentColor"
          aria-hidden="true"
        >
          <path
            fillRule="evenodd"
            d="M10.868 2.884c-.321-.772-1.415-.772-1.736 0l-1.83 4.401-4.753.381c-.833.067-1.171 1.107-.536 1.651l3.62 3.102-1.106 4.637c-.194.813.691 1.456 1.405 1.02L10 15.591l4.069 2.485c.713.436 1.598-.207 1.404-1.02l-1.106-4.637 3.62-3.102c.635-.544.297-1.584-.536-1.65l-4.752-.382-1.831-4.401Z"
            clipRule="evenodd"
          />
        </svg>
      ) : (
        <span className="h-1.5 w-1.5 rounded-full bg-neutral-400" aria-hidden="true" />
      )}
      {meta.label}
    </span>
  );
}
/** The padlock that marks psychology's confidentiality (CFP/CRP). */
export function LockIcon({ className }: { readonly className: string }) {
  return (
    <svg className={className} viewBox="0 0 20 20" fill="currentColor" aria-hidden="true">
      <path
        fillRule="evenodd"
        d="M10 1a4.5 4.5 0 0 0-4.5 4.5V9H5a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2h-.5V5.5A4.5 4.5 0 0 0 10 1Zm3 8V5.5a3 3 0 1 0-6 0V9h6Z"
        clipRule="evenodd"
      />
    </svg>
  );
}
