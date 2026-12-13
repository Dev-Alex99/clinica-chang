"use client";

import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { DateField } from "@/components/ui/date-field";
import { AUDIT_ACTION_CATEGORY_OPTIONS } from "@/lib/audit/audit-action-categories";
import { AUDIT_RESOURCE_TYPE_OPTIONS } from "@/lib/audit/audit-resource-types";
import type { AdminUserDto } from "./admin-dtos";
import { type AuditFilters, hasAuditFilters, NO_AUDIT_FILTERS } from "./audit-filters";

const CONTROL_CLASS =
  "h-8 w-full rounded-md border border-neutral-300 bg-white px-2 text-sm text-neutral-900 focus-visible:border-primary-600 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent-600 pointer-coarse:h-11";

function FilterField({
  label,
  className,
  children,
}: {
  readonly label: string;
  readonly className: string;
  readonly children: ReactNode;
}) {
  return (
    <label
      className={`flex min-w-0 flex-col gap-1 text-xs font-medium text-neutral-700 ${className}`}
    >
      {label}
      {children}
    </label>
  );
}

export interface AuditFilterBarProps {
  readonly filters: AuditFilters;
  /** The clinic's team, for "Pessoa"; empty while it loads. */
  readonly people: readonly AdminUserDto[];
  readonly onChange: (filters: AuditFilters) => void;
}

/** Pessoa, tipo de atividade, área and período of Registro de atividades (09/04). */
export function AuditFilterBar({ filters, people, onChange }: AuditFilterBarProps) {
  const set = (key: keyof AuditFilters, value: string) => onChange({ ...filters, [key]: value });
  const sortedPeople = [...people].sort((a, b) => a.fullName.localeCompare(b.fullName, "pt-BR"));
  const knowsActor =
    filters.actorId.length === 0 || sortedPeople.some((person) => person.id === filters.actorId);

  return (
    <search
      aria-label="Filtrar atividades"
      className="flex flex-wrap items-end gap-x-3 gap-y-2 border-b border-neutral-200 pb-4"
    >
      <FilterField label="Pessoa" className="w-56 max-sm:w-full">
        <select
          value={filters.actorId}
          onChange={(event) => set("actorId", event.target.value)}
          className={CONTROL_CLASS}
        >
          <option value="">Todas as pessoas</option>
          {knowsActor ? null : <option value={filters.actorId}>Pessoa fora da equipe atual</option>}
          {sortedPeople.map((person) => (
            <option key={person.id} value={person.id}>
              {person.fullName}
            </option>
          ))}
        </select>
      </FilterField>
      <FilterField label="Tipo" className="w-40 max-sm:w-full">
        <select
          value={filters.category}
          onChange={(event) => set("category", event.target.value)}
          className={CONTROL_CLASS}
        >
          <option value="">Todos os tipos</option>
          {AUDIT_ACTION_CATEGORY_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </FilterField>
      <FilterField label="Área" className="w-52 max-sm:w-full">
        <select
          value={filters.resourceType}
          onChange={(event) => set("resourceType", event.target.value)}
          className={CONTROL_CLASS}
        >
          <option value="">Todas as áreas</option>
          {AUDIT_RESOURCE_TYPE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </FilterField>
      <div className="flex gap-3 max-sm:w-full">
        <FilterField label="De" className="w-32 max-sm:flex-1">
          <DateField
            value={filters.fromDate}
            max={filters.toDate.length > 0 ? filters.toDate : undefined}
            onValueChange={(value) => set("fromDate", value)}
            className={`${CONTROL_CLASS} tabular-nums`}
          />
        </FilterField>
        <FilterField label="Até" className="w-32 max-sm:flex-1">
          <DateField
            value={filters.toDate}
            min={filters.fromDate.length > 0 ? filters.fromDate : undefined}
            onValueChange={(value) => set("toDate", value)}
            className={`${CONTROL_CLASS} tabular-nums`}
          />
        </FilterField>
      </div>
      {hasAuditFilters(filters) ? (
        <Button size="sm" variant="ghost" onClick={() => onChange(NO_AUDIT_FILTERS)}>
          Limpar filtros
        </Button>
      ) : null}
    </search>
  );
}
