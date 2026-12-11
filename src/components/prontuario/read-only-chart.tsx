"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useId, useState } from "react";
import type { ReactNode } from "react";
import { z } from "zod";
import { clinicalDocumentListResponseSchema } from "@/components/atendimento/clinical/api-schemas";
import { EvolutionPanel } from "@/components/atendimento/clinical/evolution/evolution-panel";
import type { GrowthPatient } from "@/components/atendimento/clinical/evolution/growth-curve-model";
import { HistoryPanel } from "@/components/atendimento/clinical/history-panel";
import { formatDateTimeBahia } from "@/components/atendimento/clinical/types";
import { patientSummaryResponseSchema } from "@/components/atendimento/clinical/use-patient-summary";
import type { PatientSummaryDto } from "@/components/atendimento/clinical/use-patient-summary";
import { CLINICAL_DOCUMENT_TYPE_LABELS } from "@/components/recepcao/types";
import { EXAM_ORDER_STATUSES } from "@/db/schema/enums";
import { apiFetch } from "@/lib/client/api-fetch";
import { CHART_ACCESS_REASON_REQUIRED } from "@/lib/clinical/chart-access-reasons";
import { ChartAccessReasonDialog } from "./chart-access-reason-dialog";

/** Which chart the professional reads: a doctor's medical chart or a psychologist's own sessions. */
export type ReadOnlyChartVariant = "MEDICAL" | "PSYCHOLOGY";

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

const errorCodeSchema = z.object({ error: z.object({ code: z.string() }) });

type ChartState =
  | { readonly kind: "loading" }
  | { readonly kind: "reason-required" }
  | { readonly kind: "not-found" }
  | { readonly kind: "error" }
  | { readonly kind: "ready"; readonly summary: PatientSummaryDto };

/** Fetches `url` and parses it, or `null` when it fails: a section shows its own empty state. */
async function fetchList<T>(
  url: string,
  schema: z.ZodType<{ readonly data: readonly T[] }>,
): Promise<readonly T[] | null> {
  try {
    const response = await apiFetch(url, { cache: "no-store" });
    const parsed = schema.safeParse(await response.json().catch(() => null));
    return response.ok && parsed.success ? parsed.data.data : null;
  } catch {
    return null;
  }
}

function Section({ title, children }: { readonly title: string; readonly children: ReactNode }) {
  return (
    <section aria-label={title} className="rounded-2xl border border-neutral-200 bg-white p-4">
      <h2 className="mb-2 text-sm font-bold uppercase tracking-wide text-primary-700">{title}</h2>
      {children}
    </section>
  );
}

function ItemList({
  items,
  empty,
}: {
  readonly items: readonly string[] | null;
  readonly empty: string;
}) {
  if (items === null) {
    return <p className="text-sm text-danger-800">Não foi possível carregar.</p>;
  }
  if (items.length === 0) {
    return <p className="text-sm text-neutral-900/70">{empty}</p>;
  }
  return (
    <ul className="space-y-1 text-sm text-neutral-900">
      {items.map((item, index) => (
        <li key={`${index}-${item}`}>{item}</li>
      ))}
    </ul>
  );
}

function MedicalLists({ patientId }: { readonly patientId: string }) {
  const [exams, setExams] = useState<readonly string[] | null>([]);
  const [documents, setDocuments] = useState<readonly string[] | null>([]);

  useEffect(() => {
    const id = encodeURIComponent(patientId);
    void fetchList(`/api/v1/exam-orders?patientId=${id}`, examListResponseSchema).then((rows) =>
      setExams(
        rows?.map((exam) =>
          [
            exam.examName,
            EXAM_STATUS_LABELS[exam.status],
            formatDateTimeBahia(exam.createdAt),
            exam.resultSummary,
          ]
            .filter((part): part is string => part !== null && part.length > 0)
            .join(" · "),
        ) ?? null,
      ),
    );
    void fetchList(`/api/v1/documents?patientId=${id}`, clinicalDocumentListResponseSchema).then(
      (rows) =>
        setDocuments(
          rows?.map(
            (document) =>
              `${CLINICAL_DOCUMENT_TYPE_LABELS[document.documentType]} · ${formatDateTimeBahia(document.issuedAt)}` +
              (document.revokedAt !== null ? " · anulado" : ""),
          ) ?? null,
        ),
    );
  }, [patientId]);

  return (
    <>
      <Section title="Exames">
        <ItemList items={exams} empty="Nenhum exame solicitado." />
      </Section>
      <Section title="Documentos emitidos">
        <ItemList items={documents} empty="Nenhum documento emitido." />
      </Section>
    </>
  );
}

/** "Evolução" collapsed: the series are fetched the first time the doctor opens it (spec 04, D3). */
function EvolutionSection({
  patientId,
  growthPatient,
}: {
  readonly patientId: string;
  readonly growthPatient: GrowthPatient;
}) {
  const [expanded, setExpanded] = useState(false);
  const [opened, setOpened] = useState(false);
  const panelId = useId();
  return (
    <section aria-label="Evolução" className="rounded-2xl border border-neutral-200 bg-white p-4">
      <h2 className="text-sm font-bold uppercase tracking-wide text-primary-700">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={panelId}
          onClick={() => {
            setExpanded((current) => !current);
            setOpened(true);
          }}
          className="w-full text-left uppercase"
        >
          Evolução
        </button>
      </h2>
      <div id={panelId} hidden={!expanded}>
        {opened && <EvolutionPanel patientId={patientId} growthPatient={growthPatient} />}
      </div>
    </section>
  );
}

function OwnSessions({ patientId }: { readonly patientId: string }) {
  const [sessions, setSessions] = useState<readonly string[] | null>([]);
  useEffect(() => {
    void fetchList(
      `/api/v1/patients/${encodeURIComponent(patientId)}/psychology-records`,
      sessionListResponseSchema,
    ).then((rows) =>
      setSessions(
        rows?.map(
          (session) =>
            `${session.sessionNumber === null ? "Sessão" : `Sessão nº ${session.sessionNumber}`} · ${formatDateTimeBahia(session.createdAt)}` +
            (session.status === "SIGNED" ? " · assinada" : " · rascunho"),
        ) ?? null,
      ),
    );
  }, [patientId]);
  return (
    <Section title="Minhas sessões com o paciente">
      <ItemList items={sessions} empty="Nenhuma sessão registrada por você." />
    </Section>
  );
}

/**
 * The read-only chart (`/pacientes/[patientId]/prontuario`, spec 03 D5): summary, timeline, exams
 * and issued documents, without any edit. Without an encounter today it first asks for a reason.
 */
export function ReadOnlyChart({
  patientId,
  variant,
}: {
  readonly patientId: string;
  readonly variant: ReadOnlyChartVariant;
}) {
  const router = useRouter();
  const [state, setState] = useState<ChartState>({ kind: "loading" });

  const load = useCallback(async (): Promise<void> => {
    try {
      const response = await apiFetch(`/api/v1/patients/${encodeURIComponent(patientId)}/summary`, {
        cache: "no-store",
      });
      const body: unknown = await response.json().catch(() => null);
      const summary = patientSummaryResponseSchema.safeParse(body);
      if (response.ok && summary.success) {
        setState({ kind: "ready", summary: summary.data.data });
        return;
      }
      const error = errorCodeSchema.safeParse(body);
      if (
        response.status === 403 &&
        error.success &&
        error.data.error.code === CHART_ACCESS_REASON_REQUIRED
      ) {
        setState({ kind: "reason-required" });
      } else {
        setState({ kind: response.status === 404 ? "not-found" : "error" });
      }
    } catch {
      setState({ kind: "error" });
    }
  }, [patientId]);

  useEffect(() => {
    void load();
  }, [load]);

  if (state.kind === "reason-required") {
    return (
      <ChartAccessReasonDialog
        patientId={patientId}
        onGranted={() => {
          setState({ kind: "loading" });
          void load();
        }}
        onCancel={() => router.push("/atendimento")}
      />
    );
  }
  if (state.kind !== "ready") {
    const message =
      state.kind === "loading"
        ? "Carregando prontuário..."
        : state.kind === "not-found"
          ? "Paciente não encontrado."
          : "Não foi possível abrir o prontuário.";
    return (
      <p
        role={state.kind === "loading" ? "status" : "alert"}
        className="py-8 text-center text-sm text-neutral-900/80"
      >
        {message}
      </p>
    );
  }

  const { patient, medical } = state.summary;
  return (
    <div className="space-y-3">
      <header className="rounded-2xl border border-neutral-200 bg-white px-4 py-3">
        <p className="text-xs font-semibold uppercase tracking-wide text-primary-700">
          Prontuário — somente leitura
        </p>
        <h1 className="text-xl font-bold text-neutral-900">{patient.displayName}</h1>
        <p className="text-sm text-neutral-900/80">{patient.ageLabel}</p>
      </header>
      {variant === "MEDICAL" && medical !== null && (
        <div className="grid gap-3 md:grid-cols-2">
          <Section title="Problemas ativos">
            <ItemList
              items={medical.activeProblems.map((problem) =>
                [problem.code, problem.description].filter(Boolean).join(" "),
              )}
              empty="Nenhum problema ativo."
            />
          </Section>
          <Section title="Medicamentos em uso">
            <ItemList
              items={medical.currentMedications.map((medication) =>
                [medication.name, medication.dosage, medication.frequency]
                  .filter(Boolean)
                  .join(" · "),
              )}
              empty="Nenhum medicamento em uso."
            />
          </Section>
        </div>
      )}
      {variant === "MEDICAL" ? (
        <>
          <Section title="Linha do tempo">
            <HistoryPanel patientId={patientId} currentEncounterId="" />
          </Section>
          <EvolutionSection
            patientId={patientId}
            growthPatient={{ birthDate: patient.birthDate, sex: patient.biologicalSex }}
          />
          <MedicalLists patientId={patientId} />
        </>
      ) : (
        <OwnSessions patientId={patientId} />
      )}
    </div>
  );
}
