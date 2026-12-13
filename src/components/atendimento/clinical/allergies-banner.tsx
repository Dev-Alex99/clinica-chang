"use client";

import { useCallback, useEffect, useState } from "react";
import type { AllergySeverity, AllergyStatus } from "@/db/schema/enums";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { ActionMenu } from "@/components/ui/action-menu";
import { Button } from "@/components/ui/button";
import { AlertTriangleIcon, XCircleIcon } from "@/components/ui/icons";
import { notifyPatientSafetyChanged } from "@/lib/client/patient-safety";
import { extractApiErrorMessage } from "./types";
import type { PatientAllergyDto } from "./types";
import { patientAllergyListResponseSchema, UNEXPECTED_RESPONSE_MESSAGE } from "./api-schemas";
import type { PatientAllergyReportDto } from "./api-schemas";
import {
  AllergyFields,
  allergyRequestFromDraft,
  CATEGORY_LABELS,
  emptyAllergyDraft,
  SEVERITY_LABELS,
  SUBSTANCE_REQUIRED_MESSAGE,
} from "./allergy-fields";
import { ConfirmAllergyReportForm } from "./confirm-allergy-report-form";
import { DismissAllergyReportDialog, ReportedAllergiesGroup } from "./patient-reported-allergies";
import { apiFetch } from "@/lib/client/api-fetch";
import { Form } from "@/components/ui/form";
import { useInlineFormFocus } from "./use-inline-form-focus";
import { ALLERGY_VERIFICATION_LABELS } from "@/lib/clinical/allergy-labels";

interface AllergiesBannerProps {
  readonly patientId: string;
  readonly embedded?: boolean;
  /**
   * Reading mode (the read-only prontuário, spec 05 D4): the same chips, with the patient's own
   * reports as dashed chips, and no action that changes an allergy.
   */
  readonly readOnly?: boolean;
}

const SEVERITY_CHIP_CLASSES: Readonly<Record<AllergySeverity, string>> = {
  MILD: "border-danger-300 bg-white text-danger-900",
  MODERATE: "border-danger-400 bg-danger-100 text-danger-950",
  SEVERE: "border-danger-700 bg-danger-600 text-white",
  LIFE_THREATENING: "border-danger-950 bg-danger-900 text-white font-bold",
};

export function AllergiesBanner({
  patientId,
  embedded = false,
  readOnly = false,
}: AllergiesBannerProps) {
  const [allergies, setAllergies] = useState<readonly PatientAllergyDto[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const inlineFocus = useInlineFormFocus(showForm, () => {
    setShowForm(false);
  });
  const [showInactive, setShowInactive] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [hasLoadFailed, setHasLoadFailed] = useState(false);
  const [pendingRemoval, setPendingRemoval] = useState<PatientAllergyDto | null>(null);
  const [reports, setReports] = useState<readonly PatientAllergyReportDto[]>([]);
  const [confirmingReport, setConfirmingReport] = useState<PatientAllergyReportDto | null>(null);
  const [dismissingReport, setDismissingReport] = useState<PatientAllergyReportDto | null>(null);

  const [draft, setDraft] = useState(emptyAllergyDraft);

  const loadAllergies = useCallback(async (): Promise<void> => {
    setIsLoading(true);
    setErrorMessage(null);
    setHasLoadFailed(false);
    try {
      const response = await apiFetch(`/api/v1/patients/${patientId}/allergies`, {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setHasLoadFailed(true);
        setErrorMessage(extractApiErrorMessage(json, "Não foi possível carregar as alergias."));
        return;
      }
      const parsed = patientAllergyListResponseSchema.safeParse(json);
      if (!parsed.success) {
        setHasLoadFailed(true);
        setErrorMessage(UNEXPECTED_RESPONSE_MESSAGE);
        return;
      }
      setAllergies(parsed.data.data);
      setReports(parsed.data.patientReported);
    } catch {
      setHasLoadFailed(true);
      setErrorMessage("Erro de comunicação ao carregar alergias do paciente.");
    } finally {
      setIsLoading(false);
    }
  }, [patientId]);

  useEffect(() => {
    void loadAllergies();
  }, [loadAllergies]);

  async function handleCreateAllergy(): Promise<void> {
    if (draft.substance.trim().length === 0) {
      setErrorMessage(SUBSTANCE_REQUIRED_MESSAGE);
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);
    try {
      const response = await apiFetch(`/api/v1/patients/${patientId}/allergies`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(allergyRequestFromDraft(draft)),
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setErrorMessage(extractApiErrorMessage(json, "Não foi possível registrar a alergia."));
        return;
      }
      setDraft(emptyAllergyDraft());
      setShowForm(false);
      notifyPatientSafetyChanged();
      await loadAllergies();
    } catch {
      setErrorMessage("Erro de comunicação ao registrar alergia.");
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleToggleStatus(allergyId: string, targetStatus: AllergyStatus): Promise<void> {
    setTogglingId(allergyId);
    setErrorMessage(null);
    try {
      const response = await apiFetch(`/api/v1/patients/${patientId}/allergies`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: allergyId,
          status: targetStatus,
        }),
      });
      const json: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        setErrorMessage(extractApiErrorMessage(json, "Não foi possível atualizar a alergia."));
        return;
      }
      notifyPatientSafetyChanged();
      await loadAllergies();
    } catch {
      setErrorMessage("Erro de comunicação ao atualizar alergia.");
    } finally {
      setTogglingId(null);
    }
  }

  const activeAllergies = allergies.filter((item) => item.status === "ACTIVE");
  const inactiveAllergies = allergies.filter((item) => item.status !== "ACTIVE");
  const hasActive = activeAllergies.length > 0;
  const isAlerting = hasActive || hasLoadFailed || reports.length > 0;

  function startConfirmingReport(report: PatientAllergyReportDto): void {
    setConfirmingReport(report);
    setShowForm(false);
  }

  const wrapperClass = embedded
    ? `border-t px-4 py-1.5 transition-colors ${
        isAlerting
          ? "border-danger-300 bg-danger-50 text-danger-950"
          : "border-neutral-100 bg-neutral-50 text-neutral-900"
      }`
    : `rounded-lg border px-4 py-2 shadow-2xs transition-colors ${
        isAlerting
          ? "border-danger-400 bg-danger-50 text-danger-950"
          : "border-neutral-200 bg-white text-neutral-900"
      }`;

  return (
    <section aria-label="Alergias do paciente" className={wrapperClass}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
          <span
            className={`inline-flex shrink-0 items-center gap-1 text-xs font-bold uppercase tracking-wide ${
              isAlerting ? "text-danger-800" : "text-neutral-500"
            }`}
          >
            <span className={isAlerting ? "text-danger-600" : "text-neutral-500"}>
              <AlertTriangleIcon size="sm" />
            </span>
            Alergias:
          </span>

          {hasLoadFailed && !isLoading && (
            <span className="inline-flex flex-wrap items-center gap-2 text-xs font-bold text-danger-800">
              Não verificadas: falha ao carregar as alergias
              <Button
                size="sm"
                onClick={() => {
                  void loadAllergies();
                }}
              >
                Tentar novamente
              </Button>
            </span>
          )}
          {isLoading ? (
            <span className="text-xs text-neutral-600">Carregando…</span>
          ) : !hasActive && hasLoadFailed ? null : !hasActive ? (
            <span className="text-xs text-neutral-600">Sem alergias ativas</span>
          ) : (
            activeAllergies.map((allergy) => (
              <span key={allergy.id} className="inline-flex items-center">
                <span
                  title={`${CATEGORY_LABELS[allergy.category]}${allergy.reaction !== null ? ` • Reação: ${allergy.reaction}` : ""}`}
                  aria-busy={togglingId === allergy.id || undefined}
                  className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-semibold ${SEVERITY_CHIP_CLASSES[allergy.severity]}`}
                >
                  {allergy.substance} · {SEVERITY_LABELS[allergy.severity]}
                  {allergy.reaction !== null ? ` (${allergy.reaction})` : ""}
                  {allergy.verification === "SUSPECTED"
                    ? ` · ${ALLERGY_VERIFICATION_LABELS.SUSPECTED}`
                    : ""}
                </span>
                {/* Deactivating is destructive: it lives in the allergy's menu and still asks to confirm (spec 05, D4). */}
                {readOnly ? null : (
                  <ActionMenu
                    label={`Ações da alergia a ${allergy.substance}`}
                    items={[
                      {
                        label: "Desativar alergia",
                        icon: <XCircleIcon size="sm" />,
                        danger: true,
                        disabled: togglingId === allergy.id,
                        onSelect: () => {
                          setPendingRemoval(allergy);
                        },
                      },
                    ]}
                  />
                )}
              </span>
            ))
          )}
          {readOnly &&
            reports.map((report) => (
              <span
                key={report.id}
                className="inline-flex items-center rounded-full border border-dashed border-danger-400 bg-white px-2 py-0.5 text-xs font-semibold text-danger-900"
              >
                {`${report.reportedText} · relatada pelo paciente, não verificada`}
              </span>
            ))}
        </div>

        {readOnly ? null : (
          <div className="flex shrink-0 items-center gap-1.5">
            {inactiveAllergies.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setShowInactive((prev) => !prev);
                }}
                className="rounded-md border border-neutral-200 bg-white px-2 py-0.5 text-xs font-semibold text-neutral-600 transition-colors hover:bg-neutral-50"
              >
                {showInactive ? "Ocultar inativas" : `Inativas (${inactiveAllergies.length})`}
              </button>
            )}
            <button
              type="button"
              ref={inlineFocus.triggerRef}
              onClick={() => {
                setShowForm((prev) => !prev);
                setConfirmingReport(null);
              }}
              className={`rounded-md px-2 py-0.5 text-xs font-semibold transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-danger-600 ${
                hasActive
                  ? "bg-danger-700 text-white hover:bg-danger-800"
                  : "border border-danger-200 bg-white text-danger-700 hover:bg-danger-50"
              }`}
            >
              {showForm ? "Fechar" : "+ Alergia"}
            </button>
          </div>
        )}
      </div>

      {errorMessage !== null && !(readOnly && hasLoadFailed) && (
        <div
          role="alert"
          className="mt-1.5 rounded-lg border border-danger-300 bg-danger-100 px-2.5 py-1 text-xs font-medium text-danger-900"
        >
          {errorMessage}
        </div>
      )}

      {!readOnly && reports.length > 0 && (
        <ReportedAllergiesGroup
          reports={reports}
          disabled={isSubmitting}
          onRegister={startConfirmingReport}
          onDismiss={setDismissingReport}
        />
      )}

      {showInactive && inactiveAllergies.length > 0 && (
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5 border-t border-danger-200/70 pt-1.5">
          <span className="text-xs font-semibold text-neutral-500">Inativas:</span>
          {inactiveAllergies.map((allergy) => (
            <span
              key={allergy.id}
              className="inline-flex items-center gap-1.5 rounded-full border border-neutral-200 bg-white px-2 py-0.5 text-xs text-neutral-500"
            >
              <span className="line-through">
                {allergy.substance} · {SEVERITY_LABELS[allergy.severity]}
              </span>
              <button
                type="button"
                disabled={togglingId === allergy.id}
                onClick={() => {
                  void handleToggleStatus(allergy.id, "ACTIVE");
                }}
                className="font-semibold text-primary-700 hover:underline disabled:opacity-50"
              >
                {togglingId === allergy.id ? "…" : "Reativar"}
              </button>
            </span>
          ))}
        </div>
      )}

      {confirmingReport !== null && (
        <ConfirmAllergyReportForm
          key={confirmingReport.id}
          patientId={patientId}
          report={confirmingReport}
          onCancel={() => {
            setConfirmingReport(null);
          }}
          onConfirmed={() => {
            setConfirmingReport(null);
            notifyPatientSafetyChanged();
            void loadAllergies();
          }}
        />
      )}
      {showForm && (
        <Form
          ref={inlineFocus.formRef}
          onSubmit={handleCreateAllergy}
          className="mt-2 grid gap-2 rounded-lg border border-danger-200 bg-white p-2.5 sm:grid-cols-2 lg:grid-cols-12"
        >
          <AllergyFields draft={draft} onChange={setDraft} />
          <div className="flex items-end justify-end gap-1.5 lg:col-span-2">
            <button
              type="button"
              onClick={() => {
                setShowForm(false);
              }}
              className="rounded-lg border border-neutral-300 bg-white px-2.5 py-1 text-xs font-semibold text-neutral-900 hover:bg-neutral-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={isSubmitting}
              className="rounded-lg bg-danger-700 px-3 py-1 text-xs font-semibold text-white hover:bg-danger-800 disabled:opacity-60"
            >
              {isSubmitting ? "Salvando..." : "Salvar"}
            </button>
          </div>
        </Form>
      )}
      {dismissingReport !== null && (
        <DismissAllergyReportDialog
          patientId={patientId}
          report={dismissingReport}
          onCancel={() => {
            setDismissingReport(null);
          }}
          onDismissed={() => {
            setDismissingReport(null);
            notifyPatientSafetyChanged();
            void loadAllergies();
          }}
        />
      )}
      {pendingRemoval !== null && (
        <ConfirmDialog
          title="Desativar alergia?"
          message={`"${pendingRemoval.substance}" deixará de gerar alertas de segurança nas prescrições.`}
          confirmLabel="Desativar alergia"
          onCancel={() => {
            setPendingRemoval(null);
          }}
          onConfirm={() => {
            setPendingRemoval(null);
            void handleToggleStatus(pendingRemoval.id, "RESOLVED");
          }}
        />
      )}
    </section>
  );
}
