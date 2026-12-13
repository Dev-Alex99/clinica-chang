"use client";

import { useState } from "react";
import { ChevronDownIcon, ChevronUpIcon } from "@/components/ui/icons";
import { auditActionTone, type AuditActionTone } from "@/lib/audit/audit-action-tone";
import { getAuditActionLabel } from "@/lib/audit/audit-actions";
import { getAuditActorRoleLabel } from "@/lib/audit/audit-actor-roles";
import { getAuditResourceTypeLabel } from "@/lib/audit/audit-resource-types";
import type { AuditLogItemDto } from "./admin-dtos";
import { formatDateTimeBahia } from "./admin-format";
import type { AuditEventGroup } from "./audit-event-groups";
import { TABLE_CELL, TABLE_LEAD_CELL, TABLE_ROW } from "./admin-table";

const ACTION_BADGE_CLASSES: Readonly<Record<AuditActionTone, string>> = {
  danger: "border-danger-border bg-danger-bg text-danger-text",
  success: "border-success-border bg-success-bg text-success-text",
  psychology: "border-accent-200 bg-accent-50 text-accent-800",
  change: "border-warning-border bg-warning-bg text-warning-text",
  neutral: "border-neutral-200 bg-neutral-100 text-neutral-700",
};

const BAHIA = "America/Bahia";
const DAY = new Intl.DateTimeFormat("pt-BR", {
  timeZone: BAHIA,
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});
const HOUR_MINUTE = new Intl.DateTimeFormat("pt-BR", {
  timeZone: BAHIA,
  hour: "2-digit",
  minute: "2-digit",
});
const HOUR_MINUTE_SECOND = new Intl.DateTimeFormat("pt-BR", {
  timeZone: BAHIA,
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
});
const DAY_HOUR_MINUTE = new Intl.DateTimeFormat("pt-BR", {
  timeZone: BAHIA,
  day: "2-digit",
  month: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
});

/**
 * "10/12/2026, 09:12–09:40"; with seconds when the run fits in one minute, and both ends in full
 * when it crosses midnight.
 */
export function formatAuditTimeRange(oldestIso: string, newestIso: string): string {
  const oldest = new Date(oldestIso);
  const newest = new Date(newestIso);
  if (DAY.format(oldest) === DAY.format(newest)) {
    if (HOUR_MINUTE.format(oldest) === HOUR_MINUTE.format(newest)) {
      return `${DAY.format(oldest)}, ${HOUR_MINUTE_SECOND.format(oldest)}–${HOUR_MINUTE_SECOND.format(newest)}`;
    }
    return `${DAY.format(oldest)}, ${HOUR_MINUTE.format(oldest)}–${HOUR_MINUTE.format(newest)}`;
  }
  return `${DAY_HOUR_MINUTE.format(oldest)} – ${DAY_HOUR_MINUTE.format(newest)}`;
}

function ActorCell({ event }: { readonly event: AuditLogItemDto }) {
  return (
    <td data-label="Usuário" className={TABLE_CELL}>
      <span className="block min-w-0">
        <span className="font-medium text-neutral-900">
          {event.actorName ?? event.actorEmail ?? "Sistema"}
        </span>
        {event.actorRole === null ? null : (
          <span className="text-neutral-600">
            {" · "}
            {getAuditActorRoleLabel(event.actorRole)}
          </span>
        )}
        {event.actorEmail !== null && event.actorName !== null ? (
          <span className="block text-xs break-all text-neutral-600">{event.actorEmail}</span>
        ) : null}
      </span>
    </td>
  );
}

function ActionBadge({ action }: { readonly action: string }) {
  return (
    <span
      className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-medium ${ACTION_BADGE_CLASSES[auditActionTone(action)]}`}
    >
      {getAuditActionLabel(action)}
    </span>
  );
}

const ORIGIN_CELL = `${TABLE_CELL} text-right whitespace-nowrap text-neutral-600 tabular-nums`;

/**
 * One row of the console: a single event, or a run of repeats (09/04) that reads "6 eventos" and
 * opens, right below, one row per event with its exact time and origin. Nothing is summarised
 * away: every event of the page has a row once the run is open.
 */
export function AuditEventRows({ group }: { readonly group: AuditEventGroup<AuditLogItemDto> }) {
  const [open, setOpen] = useState(false);
  const { newest, oldest, events } = group;
  const isRun = events.length > 1;
  const origins = new Set(events.map((event) => event.ipAddress ?? "—"));

  return (
    <>
      <tr className={TABLE_ROW}>
        <td className={`${TABLE_LEAD_CELL} whitespace-nowrap text-neutral-700 tabular-nums`}>
          {isRun
            ? formatAuditTimeRange(oldest.createdAt, newest.createdAt)
            : formatDateTimeBahia(newest.createdAt)}
        </td>
        <ActorCell event={newest} />
        <td data-label="Atividade" className={TABLE_CELL}>
          <span className="inline-flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
            <ActionBadge action={newest.action} />
            {isRun ? (
              <button
                type="button"
                aria-expanded={open}
                aria-label={`${open ? "Ocultar" : "Mostrar"} os ${String(events.length)} eventos`}
                onClick={() => setOpen((current) => !current)}
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-semibold text-primary-700 tabular-nums hover:bg-primary-50 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent-600 pointer-coarse:min-h-11"
              >
                {events.length} eventos
                {open ? <ChevronUpIcon size="sm" /> : <ChevronDownIcon size="sm" />}
              </button>
            ) : null}
          </span>
        </td>
        <td data-label="Área" className={TABLE_CELL}>
          {getAuditResourceTypeLabel(newest.resourceType)}
        </td>
        <td data-label="Origem" className={ORIGIN_CELL}>
          {origins.size === 1 ? (newest.ipAddress ?? "—") : `${String(origins.size)} origens`}
        </td>
      </tr>
      {isRun && open
        ? events.map((event) => (
            <tr key={event.id} className={`${TABLE_ROW} bg-neutral-50 text-neutral-700`}>
              <td className={`${TABLE_LEAD_CELL} whitespace-nowrap pl-6! tabular-nums`}>
                {formatDateTimeBahia(event.createdAt)}
              </td>
              <td className={`${TABLE_CELL} @max-2xl:hidden`} />
              <td data-label="Atividade" className={`${TABLE_CELL} text-xs`}>
                {getAuditActionLabel(event.action)}
              </td>
              <td className={`${TABLE_CELL} @max-2xl:hidden`} />
              <td data-label="Origem" className={ORIGIN_CELL}>
                {event.ipAddress ?? "—"}
              </td>
            </tr>
          ))
        : null}
    </>
  );
}
