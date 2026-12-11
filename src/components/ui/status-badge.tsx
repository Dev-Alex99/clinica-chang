/*
 * The one vocabulary of workflow statuses (spec 05, D2). Every screen shows an encounter,
 * appointment, clinical record or payment status through this map, so a status reads the same
 * in reception, the doctor's home and the cashier. Red is not used here: it is reserved for
 * clinical danger (CriticalBadge, allergies) and destructive confirmations.
 */
import type { ReactNode } from "react";
import type {
  AppointmentStatus,
  ClinicalRecordStatus,
  EncounterStatus,
  PaymentStatus,
} from "@/db/schema/enums";
import {
  CalendarCheckIcon,
  CalendarIcon,
  CheckCircleIcon,
  ClockIcon,
  LogInIcon,
  MegaphoneIcon,
  PencilIcon,
  StethoscopeIcon,
  UserXIcon,
  XCircleIcon,
} from "./icons";

export type StatusBadgeProps =
  | { readonly kind: "encounter"; readonly status: EncounterStatus }
  | { readonly kind: "appointment"; readonly status: AppointmentStatus }
  | { readonly kind: "record"; readonly status: ClinicalRecordStatus }
  | { readonly kind: "payment"; readonly status: PaymentStatus };

type Tone = "neutral" | "info" | "progress" | "attention" | "done";

interface StatusMeta {
  readonly label: string;
  readonly tone: Tone;
  readonly icon: ReactNode;
}

const ENCOUNTER: Readonly<Record<EncounterStatus, StatusMeta>> = {
  WAITING: { label: "Aguardando", tone: "attention", icon: <ClockIcon size="sm" /> },
  CALLED: { label: "Chamado", tone: "info", icon: <MegaphoneIcon size="sm" /> },
  IN_PROGRESS: { label: "Em atendimento", tone: "progress", icon: <StethoscopeIcon size="sm" /> },
  FINISHED: { label: "Finalizado", tone: "done", icon: <CheckCircleIcon size="sm" /> },
  CANCELLED: { label: "Cancelado", tone: "neutral", icon: <XCircleIcon size="sm" /> },
  NO_SHOW: { label: "Faltou", tone: "neutral", icon: <UserXIcon size="sm" /> },
};

const APPOINTMENT: Readonly<Record<AppointmentStatus, StatusMeta>> = {
  SCHEDULED: { label: "Agendado", tone: "info", icon: <CalendarIcon size="sm" /> },
  CONFIRMED: { label: "Confirmado", tone: "progress", icon: <CalendarCheckIcon size="sm" /> },
  CHECKED_IN: { label: "Chegou", tone: "attention", icon: <LogInIcon size="sm" /> },
  COMPLETED: { label: "Concluído", tone: "done", icon: <CheckCircleIcon size="sm" /> },
  CANCELLED: { label: "Cancelado", tone: "neutral", icon: <XCircleIcon size="sm" /> },
  NO_SHOW: { label: "Faltou", tone: "neutral", icon: <UserXIcon size="sm" /> },
};

const RECORD: Readonly<Record<ClinicalRecordStatus, StatusMeta>> = {
  DRAFT: { label: "Rascunho", tone: "attention", icon: <PencilIcon size="sm" /> },
  SIGNED: { label: "Assinado", tone: "done", icon: <CheckCircleIcon size="sm" /> },
};

const PAYMENT: Readonly<Record<PaymentStatus, StatusMeta>> = {
  PENDING: { label: "Pendente", tone: "attention", icon: <ClockIcon size="sm" /> },
  PAID: { label: "Pago", tone: "done", icon: <CheckCircleIcon size="sm" /> },
  CANCELLED: { label: "Cancelado", tone: "neutral", icon: <XCircleIcon size="sm" /> },
};

const TONE_CLASS: Readonly<Record<Tone, string>> = {
  neutral: "border-neutral-200 bg-neutral-100 text-neutral-700",
  info: "border-info-border bg-info-bg text-info-text",
  progress: "border-primary-200 bg-primary-50 text-primary-800",
  attention: "border-warning-border bg-warning-bg text-warning-text",
  done: "border-success-border bg-success-bg text-success-text",
};

function metaFor(props: StatusBadgeProps): StatusMeta {
  switch (props.kind) {
    case "encounter":
      return ENCOUNTER[props.status];
    case "appointment":
      return APPOINTMENT[props.status];
    case "record":
      return RECORD[props.status];
    case "payment":
      return PAYMENT[props.status];
  }
}

/** The pt-BR label of a status, for text that is not a badge (filters, announcements). */
export function statusLabel(props: StatusBadgeProps): string {
  return metaFor(props).label;
}

/** A status as a pill: icon + label + tone, never colour alone. */
export function StatusBadge(props: StatusBadgeProps) {
  const meta = metaFor(props);
  return (
    <span
      data-status={props.status}
      className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap ${TONE_CLASS[meta.tone]}`}
    >
      {meta.icon}
      {meta.label}
    </span>
  );
}
