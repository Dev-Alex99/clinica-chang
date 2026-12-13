"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { z } from "zod";
import { EvolutionPanel } from "@/components/atendimento/clinical/evolution/evolution-panel";
import { HistoryPanel } from "@/components/atendimento/clinical/history-panel";
import { patientSummaryResponseSchema } from "@/components/atendimento/clinical/use-patient-summary";
import type { PatientSummaryDto } from "@/components/atendimento/clinical/use-patient-summary";
import { NotFoundState } from "@/components/shared/not-found-state";
import { InlineAlert } from "@/components/ui/inline-alert";
import { LoadingState } from "@/components/ui/loading-state";
import { Panel } from "@/components/ui/panel";
import { Tabs } from "@/components/ui/tabs";
import { apiFetch } from "@/lib/client/api-fetch";
import { CHART_ACCESS_REASON_REQUIRED } from "@/lib/clinical/chart-access-reasons";
import { ChartAccessReasonDialog } from "./chart-access-reason-dialog";
import { DocumentList, ExamList, OwnSessionList } from "./chart-lists";
import { ChartHeader, ChartSummaryPanel } from "./chart-summary";

/** Which chart the professional reads: a doctor's medical chart or a psychologist's own sessions. */
export type ReadOnlyChartVariant = "MEDICAL" | "PSYCHOLOGY";

const errorCodeSchema = z.object({ error: z.object({ code: z.string() }) });

/** `GET /api/v1/patients/:id/chart-access`: why this professional may open the chart, if at all. */
const chartAccessStatusSchema = z.object({
  data: z.object({ basis: z.enum(["ASSIGNED_ENCOUNTER", "GRANT", "NONE"]) }),
});

type ChartState =
  | { readonly kind: "loading" }
  | { readonly kind: "reason-required" }
  | { readonly kind: "not-found" }
  | { readonly kind: "error" }
  | { readonly kind: "ready"; readonly summary: PatientSummaryDto };

/** Timeline, evolution, exams and documents: one tab mounted at a time, each loads when opened. */
function MedicalRecordTabs({ summary }: { readonly summary: PatientSummaryDto }) {
  const { patient } = summary;
  return (
    <Panel>
      <Tabs
        label="Prontuário"
        tabs={[
          {
            id: "timeline",
            label: "Linha do tempo",
            content: <HistoryPanel patientId={patient.id} currentEncounterId="" />,
          },
          {
            id: "evolution",
            label: "Evolução",
            content: (
              <EvolutionPanel
                patientId={patient.id}
                growthPatient={{ birthDate: patient.birthDate, sex: patient.biologicalSex }}
              />
            ),
          },
          { id: "exams", label: "Exames", content: <ExamList patientId={patient.id} /> },
          {
            id: "documents",
            label: "Documentos",
            content: <DocumentList patientId={patient.id} />,
          },
        ]}
      />
    </Panel>
  );
}

/**
 * The read-only chart (`/pacientes/[patientId]/prontuario`, spec 03 D5 and spec 05/12): the
 * summary bar with the allergies, the summary, and the timeline, evolution, exams and documents,
 * without any edit. Without an encounter today it first asks for a reason. The psychologist sees
 * only her own sessions.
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

  const loadSummary = useCallback(async (): Promise<void> => {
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
      // The grant can lapse between the access check and this read (the clinic day ended).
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

  /**
   * Asks first whether this professional may open the chart, so the summary is requested only
   * with a basis: without one the reason dialog opens and no read is refused with a 403 (F15).
   */
  const load = useCallback(async (): Promise<void> => {
    try {
      const response = await apiFetch(
        `/api/v1/patients/${encodeURIComponent(patientId)}/chart-access`,
        { cache: "no-store" },
      );
      const access = chartAccessStatusSchema.safeParse(await response.json().catch(() => null));
      if (response.ok && access.success) {
        if (access.data.data.basis === "NONE") {
          setState({ kind: "reason-required" });
        } else {
          await loadSummary();
        }
        return;
      }
      setState({ kind: response.status === 404 ? "not-found" : "error" });
    } catch {
      setState({ kind: "error" });
    }
  }, [patientId, loadSummary]);

  useEffect(() => {
    void load();
  }, [load]);

  if (state.kind === "reason-required") {
    return (
      <ChartAccessReasonDialog
        patientId={patientId}
        onGranted={() => {
          setState({ kind: "loading" });
          void loadSummary();
        }}
        onCancel={() => router.push("/atendimento")}
      />
    );
  }
  if (state.kind === "loading") {
    return <LoadingState label="Carregando prontuário" rows={4} />;
  }
  if (state.kind === "not-found") {
    return (
      <NotFoundState
        title="Paciente não encontrado"
        description="Este paciente não existe ou não está cadastrado nesta clínica."
      />
    );
  }
  if (state.kind === "error") {
    return (
      <InlineAlert tone="error">
        Não foi possível abrir o prontuário. Tente novamente em instantes.
      </InlineAlert>
    );
  }

  const { summary } = state;
  const isMedical = variant === "MEDICAL";
  return (
    <div className="flex flex-col gap-4">
      <ChartHeader summary={summary} showMedicalAlerts={isMedical} />
      {isMedical ? (
        <>
          {summary.medical !== null && <ChartSummaryPanel medical={summary.medical} />}
          <MedicalRecordTabs summary={summary} />
        </>
      ) : (
        <Panel title="Minhas sessões com o paciente">
          <OwnSessionList patientId={patientId} />
        </Panel>
      )}
    </div>
  );
}
