"use client";

import { Form } from "@/components/ui/form";
import { useState } from "react";
import type { FormEvent } from "react";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import type {
  ImmunotherapyCourseView,
  UpdateImmunotherapyCourseInput,
} from "@/lib/immunotherapy/immunotherapy-schemas";
import {
  CLOSED_IMMUNOTHERAPY_COURSE_STATUSES,
  DEFAULT_INTERVAL_DAYS,
  IMMUNOTHERAPY_ARM_LABELS,
  IMMUNOTHERAPY_ARMS,
  IMMUNOTHERAPY_COURSE_STATUS_LABELS,
  IMMUNOTHERAPY_PHASE_LABELS,
  IMMUNOTHERAPY_PHASES,
  IMMUNOTHERAPY_REACTION_LABELS,
} from "@/lib/immunotherapy/immunotherapy-vocabulary";
import type {
  ImmunotherapyArm,
  ImmunotherapyCourseStatus,
} from "@/lib/immunotherapy/immunotherapy-vocabulary";
import { formatClinicDate, formatClinicTime, recordDose, updateCourse } from "./immunotherapy-api";
import { FIELD_CLASS, LABEL_CLASS, PRIMARY_BUTTON } from "./new-course-form";
import { immunotherapyCourseWarningsPt } from "@/lib/immunotherapy/immunotherapy-dose-warnings";
import { ReactionControls } from "./reaction-controls";

const SECONDARY_BUTTON =
  "rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-900 hover:bg-neutral-50 disabled:opacity-60";

const CLOSING_TEXT: Readonly<
  Record<"COMPLETED" | "STOPPED", { readonly label: string; readonly message: string }>
> = {
  COMPLETED: {
    label: "Concluir",
    message: "A imunoterapia concluída não aceita novas aplicações nem alterações.",
  },
  STOPPED: {
    label: "Interromper",
    message: "A imunoterapia interrompida não aceita novas aplicações nem alterações.",
  },
};

function formatDateTime(iso: string): string {
  return `${formatClinicDate(new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bahia" }).format(new Date(iso)))} ${formatClinicTime(iso)}`;
}

export interface CourseCardProps {
  readonly course: ImmunotherapyCourseView;
  readonly encounterId: string;
  readonly patientLabel: string;
  readonly now: number;
  /** A signed record or a finished encounter: the history stays, the dose form goes. */
  readonly canApply: boolean;
  readonly onChanged: () => void;
}

/** One course: its extract and schedule, the next date, the dose form and the dose history. */
export function CourseCard({
  course,
  encounterId,
  patientLabel,
  now,
  canApply,
  onChanged,
}: CourseCardProps) {
  const [doseMl, setDoseMl] = useState("");
  const [arm, setArm] = useState<ImmunotherapyArm>("LEFT");
  const [editing, setEditing] = useState(false);
  const [lotNumber, setLotNumber] = useState(course.lotNumber);
  const [concentration, setConcentration] = useState(course.concentration);
  const [phase, setPhase] = useState(course.phase);
  const [intervalDays, setIntervalDays] = useState(String(course.intervalDays));
  // A phase change re-proposes its default interval until the doctor types one (review N24).
  const [intervalTyped, setIntervalTyped] = useState(false);
  const [closing, setClosing] = useState<"COMPLETED" | "STOPPED" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const closed = CLOSED_IMMUNOTHERAPY_COURSE_STATUSES.includes(course.status);
  const headingId = `immunotherapy-course-${course.id}`;

  async function change(
    input: Omit<UpdateImmunotherapyCourseInput, "expectedUpdatedAt">,
  ): Promise<void> {
    setBusy(true);
    const result = await updateCourse(course.id, { ...input, expectedUpdatedAt: course.updatedAt });
    setBusy(false);
    setError(result.ok ? null : result.message);
    if (result.ok) {
      setEditing(false);
      onChanged();
    }
  }

  async function onApply(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setBusy(true);
    const result = await recordDose(course.id, {
      encounterId,
      doseMl: Number.parseFloat(doseMl.replace(",", ".")),
      arm,
    });
    setBusy(false);
    setError(result.ok ? null : result.message);
    if (result.ok) {
      setDoseMl("");
      onChanged();
    }
  }

  function statusButton(status: ImmunotherapyCourseStatus, label: string) {
    return (
      <button
        type="button"
        disabled={busy}
        onClick={() =>
          status === "COMPLETED" || status === "STOPPED"
            ? setClosing(status)
            : void change({ status })
        }
        className={SECONDARY_BUTTON}
      >
        {label}
      </button>
    );
  }

  return (
    <article
      aria-labelledby={headingId}
      className="space-y-3 rounded-lg border border-neutral-200 bg-white p-3"
    >
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h4 id={headingId} className="text-sm font-bold text-neutral-900">
            {course.allergens}
          </h4>
          <p className="text-xs text-neutral-600">
            {course.manufacturer} · Lote {course.lotNumber} · {course.concentration} ·{" "}
            {IMMUNOTHERAPY_PHASE_LABELS[course.phase]} · a cada {course.intervalDays} dias
          </p>
          {course.scheduleDescription !== null && (
            <p className="text-xs text-neutral-600">Esquema: {course.scheduleDescription}</p>
          )}
          <p className="text-xs font-semibold text-neutral-900">
            {course.nextDoseDate === null
              ? "Sem próxima aplicação prevista"
              : `Próxima aplicação: ${formatClinicDate(course.nextDoseDate)}`}
          </p>
        </div>
        <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-xs font-semibold text-neutral-700 ring-1 ring-inset ring-neutral-200">
          {IMMUNOTHERAPY_COURSE_STATUS_LABELS[course.status]}
        </span>
      </header>

      {!closed &&
        immunotherapyCourseWarningsPt(course, new Date(now)).map((warning) => (
          <p
            key={warning}
            className="rounded-lg bg-amber-50 px-2 py-1 text-xs font-semibold text-amber-900 ring-1 ring-inset ring-amber-200"
          >
            {warning}
          </p>
        ))}

      {!closed && (
        <div className="flex flex-wrap gap-2">
          {course.status === "ACTIVE"
            ? statusButton("PAUSED", "Pausar")
            : statusButton("ACTIVE", "Reativar")}
          {statusButton("COMPLETED", "Concluir")}
          {statusButton("STOPPED", "Interromper")}
          <button
            type="button"
            aria-expanded={editing}
            onClick={() => setEditing((value) => !value)}
            className={SECONDARY_BUTTON}
          >
            Alterar lote ou fase
          </button>
        </div>
      )}

      {editing && !closed && (
        <Form
          aria-label="Alterar imunoterapia"
          onSubmit={(event) => {
            event.preventDefault();
            void change({
              lotNumber,
              concentration,
              phase,
              intervalDays: Number.parseInt(intervalDays, 10),
            });
          }}
          className="grid gap-2 sm:grid-cols-4"
        >
          <label className={LABEL_CLASS}>
            Lote
            <input
              required
              maxLength={60}
              value={lotNumber}
              onChange={(e) => setLotNumber(e.target.value)}
              className={FIELD_CLASS}
            />
          </label>
          <label className={LABEL_CLASS}>
            Concentração
            <input
              required
              maxLength={60}
              value={concentration}
              onChange={(e) => setConcentration(e.target.value)}
              className={FIELD_CLASS}
            />
          </label>
          <label className={LABEL_CLASS}>
            Fase
            <select
              value={phase}
              onChange={(e) => {
                const next =
                  IMMUNOTHERAPY_PHASES.find((option) => option === e.target.value) ?? phase;
                setPhase(next);
                if (!intervalTyped) {
                  setIntervalDays(String(DEFAULT_INTERVAL_DAYS[next]));
                }
              }}
              className={FIELD_CLASS}
            >
              {IMMUNOTHERAPY_PHASES.map((option) => (
                <option key={option} value={option}>
                  {IMMUNOTHERAPY_PHASE_LABELS[option]}
                </option>
              ))}
            </select>
          </label>
          <label className={LABEL_CLASS}>
            Intervalo (dias)
            <input
              required
              type="number"
              min={1}
              max={120}
              value={intervalDays}
              onChange={(e) => {
                setIntervalDays(e.target.value);
                setIntervalTyped(true);
              }}
              className={FIELD_CLASS}
            />
          </label>
          <button
            type="submit"
            disabled={busy}
            className={`${PRIMARY_BUTTON} sm:col-span-4 sm:justify-self-start`}
          >
            Salvar alterações
          </button>
        </Form>
      )}

      {course.status === "ACTIVE" && canApply && (
        <Form
          onSubmit={onApply}
          aria-label="Registrar aplicação"
          className="flex flex-wrap items-end gap-2"
        >
          <label className={LABEL_CLASS}>
            Dose (ml)
            <input
              required
              type="number"
              inputMode="decimal"
              min={0.01}
              max={5}
              step={0.01}
              value={doseMl}
              onChange={(e) => setDoseMl(e.target.value)}
              className={`${FIELD_CLASS} w-24`}
            />
          </label>
          <label className={LABEL_CLASS}>
            Braço
            <select
              value={arm}
              onChange={(e) =>
                setArm(IMMUNOTHERAPY_ARMS.find((option) => option === e.target.value) ?? "LEFT")
              }
              className={FIELD_CLASS}
            >
              {IMMUNOTHERAPY_ARMS.map((option) => (
                <option key={option} value={option}>
                  {IMMUNOTHERAPY_ARM_LABELS[option]}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" disabled={busy} className={PRIMARY_BUTTON}>
            Registrar aplicação
          </button>
        </Form>
      )}

      {error !== null && (
        <p role="alert" className="text-xs font-medium text-danger-800">
          {error}
        </p>
      )}

      {course.doses.length > 0 && (
        <table className="w-full text-left text-xs text-neutral-900">
          <caption className="sr-only">Aplicações de {course.allergens}</caption>
          <thead className="text-xs text-neutral-600">
            <tr>
              <th scope="col">Nº</th>
              <th scope="col">Data e hora</th>
              <th scope="col">Dose</th>
              <th scope="col">Braço</th>
              <th scope="col">Lote</th>
              <th scope="col">Reação</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-neutral-100">
            {[...course.doses].reverse().map((dose) => (
              <tr key={dose.id} className="align-top">
                <td className="py-1.5 tabular-nums">{dose.doseNumber}</td>
                <td className="py-1.5">{formatDateTime(dose.administeredAt)}</td>
                <td className="py-1.5 tabular-nums">{dose.doseMl.toLocaleString("pt-BR")} ml</td>
                <td className="py-1.5">{IMMUNOTHERAPY_ARM_LABELS[dose.arm]}</td>
                <td className="py-1.5">{dose.lotNumber}</td>
                <td className="space-y-1 py-1.5">
                  {dose.reaction !== null ? (
                    <>
                      <p>
                        {IMMUNOTHERAPY_REACTION_LABELS[dose.reaction.grade]}
                        {dose.reaction.detail !== null && `: ${dose.reaction.detail}`}
                      </p>
                      {dose.lateReaction !== null ? (
                        <p className="font-semibold text-danger-800">
                          {`Reação tardia: ${IMMUNOTHERAPY_REACTION_LABELS[dose.lateReaction.grade]}`}
                          {dose.lateReaction.detail !== null && `: ${dose.lateReaction.detail}`}
                        </p>
                      ) : (
                        // Reported at a later consultation: offered while one of this patient is open.
                        canApply && (
                          <ReactionControls
                            doseId={dose.id}
                            patientLabel={`${patientLabel}, aplicação ${dose.doseNumber}`}
                            onset="LATE"
                            onRecorded={onChanged}
                          />
                        )
                      )}
                    </>
                  ) : (
                    <>
                      <p className="font-semibold text-warning-800">
                        {Date.parse(dose.observationEndsAt) > now
                          ? `Em observação até ${formatClinicTime(dose.observationEndsAt)}`
                          : `Observação encerrada às ${formatClinicTime(dose.observationEndsAt)}: registre a reação`}
                      </p>
                      <ReactionControls
                        doseId={dose.id}
                        patientLabel={`${patientLabel}, aplicação ${dose.doseNumber}`}
                        onRecorded={onChanged}
                      />
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {closing !== null && (
        <ConfirmDialog
          title={`${CLOSING_TEXT[closing].label} imunoterapia`}
          message={CLOSING_TEXT[closing].message}
          confirmLabel={CLOSING_TEXT[closing].label}
          tone="danger"
          onCancel={() => setClosing(null)}
          onConfirm={() => {
            const status = closing;
            setClosing(null);
            void change({ status });
          }}
        />
      )}
    </article>
  );
}
