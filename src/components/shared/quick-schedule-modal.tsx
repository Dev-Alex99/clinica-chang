"use client";

import dynamic from "next/dynamic";

const BAHIA_TIMEZONE = "America/Bahia";

export interface QuickScheduleResult {
  readonly date: string;
  readonly startLabel: string;
  readonly professionalName: string;
}

export interface QuickScheduleModalProps {
  readonly open: boolean;
  readonly onClose: () => void;
  readonly patientId: string;
  readonly patientName: string;
  readonly defaultDate?: string;
  readonly defaultProfessionalId?: string;
  readonly defaultSpecialtyId?: string;
  readonly referralId?: string;
  readonly title?: string;
  readonly onScheduled: (result: QuickScheduleResult) => void;
}

export function getTodayBahiaDateString(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: BAHIA_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());

  const year = parts.find((p) => p.type === "year")?.value ?? "2026";
  const month = parts.find((p) => p.type === "month")?.value ?? "01";
  const day = parts.find((p) => p.type === "day")?.value ?? "01";
  return `${year}-${month}-${day}`;
}

export function addDaysToIsoDate(dateStr: string, deltaDays: number): string {
  const parts = dateStr.split("-");
  const year = Number(parts[0]);
  const month = Number(parts[1]);
  const day = Number(parts[2]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
    return dateStr;
  }
  const d = new Date(Date.UTC(year, month - 1, day + deltaDays));
  const y = String(d.getUTCFullYear()).padStart(4, "0");
  const m = String(d.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(d.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${dd}`;
}

export function formatShortDatePtBr(dateStr: string): string {
  const parts = dateStr.split("-");
  const month = parts[1];
  const day = parts[2];
  if (month === undefined || day === undefined) {
    return dateStr;
  }
  return `${day}/${month}`;
}

// The dialog's code loads the first time it opens (spec 05, ticket 04): the screens that offer
// "Agendar retorno" do not pay for it until someone books.
const QuickScheduleDialog = dynamic(
  () => import("./quick-schedule-modal-dialog").then((module) => module.QuickScheduleDialog),
  { ssr: false },
);

/** Book a patient into a free time of a professional's day (return, referral, follow-up). */
export function QuickScheduleModal({ open, ...props }: QuickScheduleModalProps) {
  return open ? <QuickScheduleDialog {...props} /> : null;
}
