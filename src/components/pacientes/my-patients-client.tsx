"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { returnFocus } from "@/components/shared/focus-return";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/ui/empty-state";
import { Field } from "@/components/ui/field";
import { ChevronLeftIcon, ChevronRightIcon } from "@/components/ui/icons";
import { InlineAlert } from "@/components/ui/inline-alert";
import { LoadingState } from "@/components/ui/loading-state";
import { PageHeader } from "@/components/ui/page-header";
import { Panel } from "@/components/ui/panel";
import { apiFetch } from "@/lib/client/api-fetch";
import { UNEXPECTED_RESPONSE_MESSAGE } from "@/lib/client/api-response";
import { useLatestRequest } from "@/lib/client/use-latest-request";
import {
  DEFAULT_MY_PATIENTS_PERIOD,
  MY_PATIENTS_PAGE_SIZE,
  MY_PATIENTS_PERIODS,
  MY_PATIENTS_SEARCH_MAX_LENGTH,
  myPatientsResponseSchema,
  parseMyPatientsPeriod,
} from "@/lib/patients/my-patients-schemas";
import type { MyPatientsPeriod, MyPatientsResponse } from "@/lib/patients/my-patients-schemas";
import { MyPatientsTable, myPatientRowFocusKey } from "./my-patients-table";

const SEARCH_DEBOUNCE_MS = 300;
const LONGEST_PERIOD = MY_PATIENTS_PERIODS[MY_PATIENTS_PERIODS.length - 1];
/** The address keeps the filters (`?periodo=&q=`), so a reload or a "back" shows the same list. */
const PERIOD_PARAM = "periodo";
const QUERY_PARAM = "q";
/** The patient whose chart was opened from the list, to put the focus back on their row. */
const OPENED_PATIENT_KEY = "my-patients:opened-patient";
const errorResponseSchema = z.object({ error: z.object({ message: z.string() }) });

type LoadState =
  | { readonly kind: "loading" }
  | { readonly kind: "error"; readonly message: string }
  | { readonly kind: "ready"; readonly page: MyPatientsResponse };

/** The period as a segmented control: native radios, so arrows move between them. */
function PeriodPicker({
  value,
  onChange,
}: {
  readonly value: MyPatientsPeriod;
  readonly onChange: (next: MyPatientsPeriod) => void;
}) {
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="mb-1 text-sm font-medium text-neutral-800">Período</legend>
      <div className="inline-flex rounded-md border border-neutral-300 bg-white p-0.5">
        {MY_PATIENTS_PERIODS.map((period) => (
          <label
            key={period}
            className="relative inline-flex h-8 cursor-pointer items-center rounded-md px-3 text-sm font-medium whitespace-nowrap text-neutral-700 transition-colors hover:bg-neutral-100 has-checked:bg-primary-50 has-checked:text-primary-800 has-focus-visible:outline-2 has-focus-visible:outline-offset-1 has-focus-visible:outline-accent-600 pointer-coarse:min-h-11"
          >
            <input
              type="radio"
              name="my-patients-period"
              value={period}
              checked={value === period}
              onChange={() => onChange(period)}
              className="sr-only"
            />
            {period} dias
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Rewrites the address without navigating: the list is already on screen. */
function writeFiltersToAddress(period: MyPatientsPeriod, query: string): void {
  const url = new URL(window.location.href);
  url.searchParams.delete(PERIOD_PARAM);
  url.searchParams.delete(QUERY_PARAM);
  if (period !== DEFAULT_MY_PATIENTS_PERIOD) {
    url.searchParams.set(PERIOD_PARAM, period);
  }
  if (query.length > 0) {
    url.searchParams.set(QUERY_PARAM, query);
  }
  const next = `${url.pathname}${url.search}${url.hash}`;
  if (next !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
    window.history.replaceState(window.history.state, "", next);
  }
}

function rememberOpenedPatient(patientId: string): void {
  try {
    window.sessionStorage.setItem(OPENED_PATIENT_KEY, patientId);
  } catch {
    // Storage may be unavailable (private mode): the focus then simply starts at the top.
  }
}

/** The patient opened before coming back, read once: the next visit starts at the top. */
function takeOpenedPatient(): string | null {
  try {
    const patientId = window.sessionStorage.getItem(OPENED_PATIENT_KEY);
    window.sessionStorage.removeItem(OPENED_PATIENT_KEY);
    return patientId;
  } catch {
    return null;
  }
}

/**
 * Back from a chart opened here, puts the focus on that patient's row, or on `<main>` when the
 * row is gone, so the keyboard user goes on where they left.
 */
function useFocusOnReturn(state: LoadState): void {
  const pending = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (pending.current === undefined) {
      pending.current = takeOpenedPatient();
    }
    const patientId = pending.current;
    if (state.kind !== "ready" || patientId === null) {
      return;
    }
    pending.current = null;
    const key = myPatientRowFocusKey(patientId);
    const row = document.querySelector<HTMLElement>(`[data-focus-return="${CSS.escape(key)}"]`);
    returnFocus({ opener: null, anchors: row === null ? [] : [{ element: row, key }] });
  }, [state]);
}

function rangeLabel(pagination: MyPatientsResponse["pagination"]): string {
  const first = pagination.offset + 1;
  const last = Math.min(pagination.offset + pagination.limit, pagination.total);
  return `${first}–${last} de ${pagination.total}`;
}

/**
 * "Meus pacientes" (spec 07, ticket 01): the patients the professional attended, latest visit
 * first, filtered by period and by name, a page at a time. Each name opens the chart.
 */
export function MyPatientsClient() {
  const searchParams = useSearchParams();
  const [period, setPeriod] = useState<MyPatientsPeriod>(
    () => parseMyPatientsPeriod(searchParams.get(PERIOD_PARAM)) ?? DEFAULT_MY_PATIENTS_PERIOD,
  );
  const [searchText, setSearchText] = useState(() =>
    (searchParams.get(QUERY_PARAM) ?? "").slice(0, MY_PATIENTS_SEARCH_MAX_LENGTH),
  );
  const [query, setQuery] = useState(() => searchText.trim());
  const [offset, setOffset] = useState(0);
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const beginRequest = useLatestRequest();

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setQuery(searchText.trim());
      setOffset(0);
    }, SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [searchText]);

  const load = useCallback(async () => {
    const isLatest = beginRequest();
    setState((current) => (current.kind === "ready" ? current : { kind: "loading" }));
    const params = new URLSearchParams({
      period,
      limit: String(MY_PATIENTS_PAGE_SIZE),
      offset: String(offset),
    });
    if (query.length > 0) {
      params.set("q", query);
    }
    try {
      const response = await apiFetch(`/api/v1/my-patients?${params.toString()}`, {
        cache: "no-store",
      });
      const body: unknown = await response.json().catch(() => null);
      if (!isLatest()) {
        return;
      }
      if (!response.ok) {
        const parsedError = errorResponseSchema.safeParse(body);
        setState({
          kind: "error",
          message: parsedError.success
            ? parsedError.data.error.message
            : "Não foi possível carregar seus pacientes.",
        });
        return;
      }
      const parsed = myPatientsResponseSchema.safeParse(body);
      setState(
        parsed.success
          ? { kind: "ready", page: parsed.data }
          : { kind: "error", message: UNEXPECTED_RESPONSE_MESSAGE },
      );
    } catch {
      if (isLatest()) {
        setState({ kind: "error", message: "Falha de comunicação ao carregar seus pacientes." });
      }
    }
  }, [beginRequest, period, query, offset]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    writeFiltersToAddress(period, query);
  }, [period, query]);

  useFocusOnReturn(state);

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Meus pacientes"
        description="Pacientes que você atendeu, do atendimento mais recente ao mais antigo."
      />
      <div className="flex flex-wrap items-end gap-x-6 gap-y-4">
        <div className="w-full max-w-sm">
          <Field label="Buscar na lista">
            {(control) => (
              <input
                {...control}
                type="search"
                autoComplete="off"
                maxLength={MY_PATIENTS_SEARCH_MAX_LENGTH}
                placeholder="Nome do paciente"
                value={searchText}
                onChange={(event) => setSearchText(event.target.value)}
              />
            )}
          </Field>
        </div>
        <PeriodPicker
          value={period}
          onChange={(next) => {
            setPeriod(next);
            setOffset(0);
          }}
        />
      </div>
      <MyPatientsResults
        state={state}
        period={period}
        hasQuery={query.length > 0}
        onRetry={() => void load()}
        onPage={setOffset}
        onOpenPatient={rememberOpenedPatient}
      />
    </div>
  );
}

function MyPatientsResults({
  state,
  period,
  hasQuery,
  onRetry,
  onPage,
  onOpenPatient,
}: {
  readonly state: LoadState;
  readonly period: MyPatientsPeriod;
  readonly hasQuery: boolean;
  readonly onRetry: () => void;
  readonly onPage: (offset: number) => void;
  readonly onOpenPatient: (patientId: string) => void;
}) {
  if (state.kind === "loading") {
    return (
      <Panel>
        <LoadingState label="Carregando seus pacientes" rows={5} />
      </Panel>
    );
  }
  if (state.kind === "error") {
    return (
      <div className="flex flex-col items-start gap-3">
        <InlineAlert tone="error" title="Não foi possível carregar a lista">
          {state.message}
        </InlineAlert>
        <Button onClick={onRetry}>Tentar novamente</Button>
      </div>
    );
  }
  const { data, domain, pagination } = state.page;
  if (data.length === 0) {
    return hasQuery ? (
      <EmptyState
        title="Nenhum paciente encontrado"
        description={`Nenhum paciente com esse nome foi atendido por você nos últimos ${period} dias. Para buscar em toda a clínica, use Buscar paciente (Ctrl K).`}
      />
    ) : (
      <EmptyState
        title={`Nenhum paciente atendido nos últimos ${period} dias`}
        description={
          period === LONGEST_PERIOD
            ? "Aqui aparecem os pacientes que você atende, com a data da última consulta. Use Buscar paciente (Ctrl K) para encontrar qualquer paciente da clínica."
            : "Aqui aparecem os pacientes que você atende, com a data da última consulta. Escolha um período maior ou use Buscar paciente (Ctrl K) para encontrar qualquer paciente da clínica."
        }
      />
    );
  }
  const hasPrevious = pagination.offset > 0;
  const hasNext = pagination.offset + pagination.limit < pagination.total;
  const hasPages = pagination.total > pagination.limit;
  return (
    <section
      aria-label="Lista de pacientes"
      className="rounded-lg border border-neutral-200 bg-white"
    >
      <MyPatientsTable domain={domain} patients={data} onOpenPatient={onOpenPatient} />
      {hasPages ? (
        <nav
          aria-label="Paginação"
          className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-200 px-4 py-3"
        >
          <p className="text-sm text-neutral-600 tabular-nums">{rangeLabel(pagination)}</p>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              icon={<ChevronLeftIcon size="sm" />}
              disabled={!hasPrevious}
              onClick={() => onPage(Math.max(0, pagination.offset - pagination.limit))}
            >
              Anterior
            </Button>
            <Button
              size="sm"
              disabled={!hasNext}
              onClick={() => onPage(pagination.offset + pagination.limit)}
            >
              Próxima
              <ChevronRightIcon size="sm" />
            </Button>
          </div>
        </nav>
      ) : null}
    </section>
  );
}
