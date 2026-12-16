import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ImmunotherapyCourseView } from "@/lib/immunotherapy/immunotherapy-schemas";
import { CourseCard } from "./course-card";

/**
 * Clinical audit 2026-12-16 (A11/A12): the card warns before the next application after a systemic
 * reaction (AAAAI/ACAAI Allergen Immunotherapy Practice Parameter Update 2026, Table 10).
 */
const COURSE: ImmunotherapyCourseView = {
  id: "0193b7a0-0000-7000-8000-000000000001",
  patientId: "0193b7a0-0000-7000-8000-000000000002",
  allergens: "Ácaros",
  manufacturer: "IPI ASAC",
  lotNumber: "L-1",
  concentration: "1:1000",
  phase: "INDUCTION",
  scheduleDescription: null,
  intervalDays: 7,
  status: "ACTIVE",
  createdAt: "2026-12-01T12:00:00.000Z",
  updatedAt: "2026-12-01T12:00:00.000Z",
  nextDoseDate: "2026-12-11",
  doses: [
    {
      id: "0193b7a0-0000-7000-8000-000000000010",
      courseId: "0193b7a0-0000-7000-8000-000000000001",
      encounterId: "0193b7a0-0000-7000-8000-000000000003",
      doseNumber: 1,
      administeredAt: "2026-12-04T13:00:00.000Z",
      doseMl: 0.1,
      arm: "LEFT",
      lotNumber: "L-1",
      concentration: "1:1000",
      phase: "INDUCTION",
      administeredByName: "Médica",
      observationEndsAt: "2026-12-04T13:30:00.000Z",
      reaction: { grade: "SYSTEMIC", detail: null, recordedAt: "2026-12-04T13:30:00.000Z" },
      lateReaction: null,
    },
  ],
};

describe("CourseCard: warnings before the next application (audit 2026-12-16)", () => {
  it("warns to reassess the dose after a systemic reaction", () => {
    render(
      <CourseCard
        course={COURSE}
        encounterId="0193b7a0-0000-7000-8000-000000000003"
        patientLabel="Paciente"
        now={Date.parse("2026-12-11T12:00:00.000Z")}
        canApply={false}
        onChanged={() => undefined}
      />,
    );
    expect(screen.getByText(/A última aplicação teve reação sistêmica/)).toBeDefined();
  });
});
