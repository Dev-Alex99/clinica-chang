"use client";

import { useCallback, useEffect, useState } from "react";
import type { ImmunotherapyCourseView } from "@/lib/immunotherapy/immunotherapy-schemas";
import { CLOSED_IMMUNOTHERAPY_COURSE_STATUSES } from "@/lib/immunotherapy/immunotherapy-vocabulary";
import { useLatestRequest } from "@/lib/client/use-latest-request";
import { CourseCard } from "./course-card";
import { fetchPatientCourses, useNow } from "./immunotherapy-api";
import { NewCourseForm, PRIMARY_BUTTON } from "./new-course-form";

export interface ImmunotherapyPanelProps {
  readonly patientId: string;
  readonly patientLabel: string;
  readonly encounterId: string;
  /** Doses are applied only while the consultation is open. */
  readonly canApply: boolean;
}

/**
 * "Imunoterapia" in the Alergologia workspace (spec 04, D7, OD8): the patient's courses, the
 * application of a dose by the doctor during the consultation (which starts its 30-minute
 * observation), the reaction and the next date. Pending clinical validation (Dra. Adalfa).
 */
export function ImmunotherapyPanel({
  patientId,
  patientLabel,
  encounterId,
  canApply,
}: ImmunotherapyPanelProps) {
  const [courses, setCourses] = useState<readonly ImmunotherapyCourseView[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const beginRequest = useLatestRequest();
  const now = useNow();

  const load = useCallback(async () => {
    const isLatest = beginRequest();
    const result = await fetchPatientCourses(patientId);
    if (!isLatest()) {
      return;
    }
    if (result.ok) {
      setCourses(result.data.courses);
      setError(null);
    } else {
      setError(result.message);
    }
  }, [beginRequest, patientId]);

  useEffect(() => {
    void load();
  }, [load]);

  // Open courses first, the most recent on top.
  const ordered = [...(courses ?? [])]
    .reverse()
    .sort(
      (left, right) =>
        Number(CLOSED_IMMUNOTHERAPY_COURSE_STATUSES.includes(left.status)) -
        Number(CLOSED_IMMUNOTHERAPY_COURSE_STATUSES.includes(right.status)),
    );

  return (
    <section
      aria-labelledby="immunotherapy-panel-heading"
      className="space-y-3 rounded-2xl border border-neutral-200 bg-neutral-50 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="immunotherapy-panel-heading" className="text-sm font-bold text-neutral-900">
          Imunoterapia
        </h3>
        {!starting && (
          <button type="button" onClick={() => setStarting(true)} className={PRIMARY_BUTTON}>
            Nova imunoterapia
          </button>
        )}
      </div>
      {starting && (
        <NewCourseForm
          patientId={patientId}
          onCancel={() => setStarting(false)}
          onStarted={() => {
            setStarting(false);
            void load();
          }}
        />
      )}
      {error !== null && (
        <p role="alert" className="text-xs font-medium text-danger-800">
          {error}
        </p>
      )}
      {courses === null && error === null ? (
        <p className="text-xs text-neutral-600">Carregando imunoterapia...</p>
      ) : (
        courses !== null &&
        courses.length === 0 && (
          <p className="text-xs text-neutral-600">
            Nenhuma imunoterapia registrada para este paciente.
          </p>
        )
      )}
      {ordered.map((course) => (
        <CourseCard
          key={`${course.id}-${course.updatedAt}`}
          course={course}
          encounterId={encounterId}
          patientLabel={patientLabel}
          now={now}
          canApply={canApply}
          onChanged={() => void load()}
        />
      ))}
    </section>
  );
}
