import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { ImmunotherapyCourseView } from "@/lib/immunotherapy/immunotherapy-schemas";
import { CourseCard } from "./course-card";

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
  nextDoseDate: null,
  doses: [],
};

function renderCard(): void {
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
}

describe("CourseCard: changing the phase (review N24)", () => {
  it("re-proposes the new phase's default interval", async () => {
    const user = userEvent.setup();
    renderCard();
    await user.click(screen.getByRole("button", { name: "Alterar lote ou fase" }));
    await user.selectOptions(screen.getByRole("combobox", { name: "Fase" }), "MAINTENANCE");
    expect(screen.getByRole("spinbutton", { name: "Intervalo (dias)" })).toHaveProperty(
      "value",
      "30",
    );
  });

  it("keeps an interval the doctor typed in this edit", async () => {
    const user = userEvent.setup();
    renderCard();
    await user.click(screen.getByRole("button", { name: "Alterar lote ou fase" }));
    const interval = screen.getByRole("spinbutton", { name: "Intervalo (dias)" });
    await user.clear(interval);
    await user.type(interval, "21");
    await user.selectOptions(screen.getByRole("combobox", { name: "Fase" }), "MAINTENANCE");
    expect(interval).toHaveProperty("value", "21");
  });
});
