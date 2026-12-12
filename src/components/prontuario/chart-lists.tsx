"use client";

import { useEffect, useState } from "react";
import { z } from "zod";
import { clinicalDocumentListResponseSchema } from "@/components/atendimento/clinical/api-schemas";
import { formatDateTimeBahia } from "@/components/atendimento/clinical/types";
import { CLINICAL_DOCUMENT_TYPE_LABELS } from "@/components/recepcao/types";
import { EmptyState } from "@/components/ui/empty-state";
import { InlineAlert } from "@/components/ui/inline-alert";
import { LoadingState } from "@/components/ui/loading-state";
import { EXAM_ORDER_STATUSES } from "@/db/schema/enums";
import { apiFetch } from "@/lib/client/api-fetch";

const examListResponseSchema = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      examName: z.string(),
      status: z.enum(EXAM_ORDER_STATUSES),
      createdAt: z.string(),
      resultDate: z.string().nullable(),
      resultSummary: z.string().nullable(),
    }),
  ),
});

const sessionListResponseSchema = z.object({
  data: z.array(
    z.object({
      id: z.string(),
      sessionNumber: z.number().nullable(),
      status: z.string(),
      createdAt: z.string(),
    }),
  ),
});

const EXAM_STATUS_LABELS: Readonly<Record<(typeof EXAM_ORDER_STATUSES)[number], string>> = {
  PENDING: "Aguardando resultado",
  RESULT_RECEIVED: "Resultado para revisar",
  REVIEWED: "Revisado",
  CANCELLED: "Cancelado",
};

/** One line of a read-only list: what it is, and its facts after it. */
interface ChartListItem {
  readonly id: string;
  readonly title: string;
  readonly meta: string;
}

type ListState =
  | { readonly kind: "loading" }
  | { readonly kind: "error" }
  | { readonly kind: "loaded"; readonly items: readonly ChartListItem[] };

/** Fetches `url` once per mount and maps its rows; a failure shows the list's own error. */
function useChartList<T>(
  url: string,
  schema: z.ZodType<{ readonly data: readonly T[] }, z.ZodTypeDef, unknown>,
  toItem: (row: T) => ChartListItem,
): ListState {
  const [state, setState] = useState<ListState>({ kind: "loading" });
  useEffect(() => {
    let active = true;
    void (async () => {
      let next: ListState;
      try {
        const response = await apiFetch(url, { cache: "no-store" });
        const parsed = schema.safeParse(await response.json().catch(() => null));
        next =
          response.ok && parsed.success
            ? { kind: "loaded", items: parsed.data.data.map(toItem) }
            : { kind: "error" };
      } catch {
        next = { kind: "error" };
      }
      if (active) setState(next);
    })();
    return () => {
      active = false;
    };
    // Every caller passes module-level `schema` and `toItem`: only `url` changes between renders.
  }, [url, schema, toItem]);
  return state;
}

function ChartList({
  state,
  loadingLabel,
  emptyTitle,
  errorMessage,
}: {
  readonly state: ListState;
  readonly loadingLabel: string;
  readonly emptyTitle: string;
  readonly errorMessage: string;
}) {
  if (state.kind === "loading") return <LoadingState label={loadingLabel} rows={3} />;
  if (state.kind === "error") return <InlineAlert tone="error">{errorMessage}</InlineAlert>;
  if (state.items.length === 0) return <EmptyState title={emptyTitle} />;
  return (
    <ul className="divide-y divide-neutral-100">
      {state.items.map((item) => (
        <li key={item.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 py-2.5">
          <span className="text-base text-neutral-900">{item.title}</span>
          <span className="text-sm text-neutral-600">{item.meta}</span>
        </li>
      ))}
    </ul>
  );
}

function examItem(exam: z.infer<typeof examListResponseSchema>["data"][number]): ChartListItem {
  return {
    id: exam.id,
    title: exam.examName,
    meta: [EXAM_STATUS_LABELS[exam.status], formatDateTimeBahia(exam.createdAt), exam.resultSummary]
      .filter((part): part is string => part !== null && part.length > 0)
      .join(" · "),
  };
}

function documentItem(
  document: z.infer<typeof clinicalDocumentListResponseSchema>["data"][number],
): ChartListItem {
  return {
    id: document.id,
    title: CLINICAL_DOCUMENT_TYPE_LABELS[document.documentType],
    meta:
      formatDateTimeBahia(document.issuedAt) + (document.revokedAt !== null ? " · anulado" : ""),
  };
}

function sessionItem(
  session: z.infer<typeof sessionListResponseSchema>["data"][number],
): ChartListItem {
  return {
    id: session.id,
    title: session.sessionNumber === null ? "Sessão" : `Sessão nº ${session.sessionNumber}`,
    meta: `${formatDateTimeBahia(session.createdAt)} · ${session.status === "SIGNED" ? "assinada" : "rascunho"}`,
  };
}

export function ExamList({ patientId }: { readonly patientId: string }) {
  const state = useChartList(
    `/api/v1/exam-orders?patientId=${encodeURIComponent(patientId)}`,
    examListResponseSchema,
    examItem,
  );
  return (
    <ChartList
      state={state}
      loadingLabel="Carregando exames"
      emptyTitle="Nenhum exame solicitado"
      errorMessage="Não foi possível carregar os exames."
    />
  );
}

export function DocumentList({ patientId }: { readonly patientId: string }) {
  const state = useChartList(
    `/api/v1/documents?patientId=${encodeURIComponent(patientId)}`,
    clinicalDocumentListResponseSchema,
    documentItem,
  );
  return (
    <ChartList
      state={state}
      loadingLabel="Carregando documentos"
      emptyTitle="Nenhum documento emitido"
      errorMessage="Não foi possível carregar os documentos."
    />
  );
}

/** The psychologist's own sessions with the patient: nothing of other professionals. */
export function OwnSessionList({ patientId }: { readonly patientId: string }) {
  const state = useChartList(
    `/api/v1/patients/${encodeURIComponent(patientId)}/psychology-records`,
    sessionListResponseSchema,
    sessionItem,
  );
  return (
    <ChartList
      state={state}
      loadingLabel="Carregando sessões"
      emptyTitle="Nenhuma sessão registrada por você"
      errorMessage="Não foi possível carregar as sessões."
    />
  );
}
