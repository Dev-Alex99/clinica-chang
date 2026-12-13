"use client";

import { Form } from "@/components/ui/form";
import { useState } from "react";
import type { FormEvent } from "react";
import type { ImmunotherapyCourseView } from "@/lib/immunotherapy/immunotherapy-schemas";
import {
  DEFAULT_INTERVAL_DAYS,
  IMMUNOTHERAPY_PHASE_LABELS,
  IMMUNOTHERAPY_PHASES,
} from "@/lib/immunotherapy/immunotherapy-vocabulary";
import type { ImmunotherapyPhase } from "@/lib/immunotherapy/immunotherapy-vocabulary";
import { startCourse } from "./immunotherapy-api";

export const FIELD_CLASS =
  "mt-1 block w-full rounded-lg border border-neutral-300 px-2 py-1 text-sm font-normal";
export const LABEL_CLASS = "block text-xs font-semibold text-neutral-900";
export const PRIMARY_BUTTON =
  "rounded-lg bg-primary-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-60 lg:min-h-9";

export interface NewCourseFormProps {
  readonly patientId: string;
  readonly onStarted: (course: ImmunotherapyCourseView) => void;
  readonly onCancel: () => void;
}

/**
 * "Nova imunoterapia": the extract (allergens, manufacturer, lot, concentration), the phase and the
 * schedule. Picking a phase proposes its default interval (pending clinical validation).
 */
export function NewCourseForm({ patientId, onStarted, onCancel }: NewCourseFormProps) {
  const [allergens, setAllergens] = useState("");
  const [manufacturer, setManufacturer] = useState("");
  const [lotNumber, setLotNumber] = useState("");
  const [concentration, setConcentration] = useState("");
  const [phase, setPhase] = useState<ImmunotherapyPhase>("INDUCTION");
  const [scheduleDescription, setScheduleDescription] = useState("");
  const [intervalDays, setIntervalDays] = useState(String(DEFAULT_INTERVAL_DAYS.INDUCTION));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setBusy(true);
    const result = await startCourse(patientId, {
      allergens,
      manufacturer,
      lotNumber,
      concentration,
      phase,
      scheduleDescription,
      intervalDays: Number.parseInt(intervalDays, 10),
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.message);
      return;
    }
    onStarted(result.data);
  }

  return (
    <Form
      onSubmit={onSubmit}
      aria-label="Nova imunoterapia"
      className="grid gap-3 rounded-lg border border-neutral-200 p-3 sm:grid-cols-2"
    >
      <label className={`${LABEL_CLASS} sm:col-span-2`}>
        Alérgenos
        <input
          required
          maxLength={300}
          value={allergens}
          onChange={(e) => setAllergens(e.target.value)}
          className={FIELD_CLASS}
        />
      </label>
      <label className={LABEL_CLASS}>
        Fabricante
        <input
          required
          maxLength={120}
          value={manufacturer}
          onChange={(e) => setManufacturer(e.target.value)}
          className={FIELD_CLASS}
        />
      </label>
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
              IMMUNOTHERAPY_PHASES.find((option) => option === e.target.value) ?? "INDUCTION";
            setPhase(next);
            setIntervalDays(String(DEFAULT_INTERVAL_DAYS[next]));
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
        Esquema
        <input
          maxLength={300}
          value={scheduleDescription}
          onChange={(e) => setScheduleDescription(e.target.value)}
          className={FIELD_CLASS}
        />
      </label>
      <label className={LABEL_CLASS}>
        Intervalo entre aplicações (dias)
        <input
          required
          type="number"
          inputMode="numeric"
          min={1}
          max={120}
          value={intervalDays}
          onChange={(e) => setIntervalDays(e.target.value)}
          className={FIELD_CLASS}
        />
      </label>
      {error !== null && (
        <p role="alert" className="text-xs font-medium text-danger-800 sm:col-span-2">
          {error}
        </p>
      )}
      <div className="flex gap-2 sm:col-span-2">
        <button type="submit" disabled={busy} className={PRIMARY_BUTTON}>
          Iniciar imunoterapia
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-lg border border-neutral-300 bg-white px-3 py-1.5 text-xs font-semibold text-neutral-900 hover:bg-neutral-50"
        >
          Cancelar
        </button>
      </div>
    </Form>
  );
}
