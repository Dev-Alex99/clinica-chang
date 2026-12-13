import { render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { EncounterQueueItemDto } from "../doctor-queue-schemas";
import { ActiveEncounterCard } from "./active-encounter-card";

const IN_PROGRESS: EncounterQueueItemDto = {
  id: "0193a1b2-0000-7000-8000-000000000031",
  appointmentId: null,
  patientId: "0193a1b2-0000-7000-8000-000000000012",
  patientDisplayName: "Maria Clara Souza Santos",
  patientAgeLabel: "38 anos",
  appointmentType: "FIRST_VISIT",
  receptionNote: null,
  triage: { recorded: false, chiefComplaintPreview: null, flags: [] },
  professionalId: "0193a1b2-0000-7000-8000-000000000013",
  professionalName: "Dr. Carlos Chang",
  specialtyId: "0193a1b2-0000-7000-8000-000000000015",
  specialtyCode: "CLINICA_GERAL",
  specialtyName: "Clínica Geral",
  roomId: "0193a1b2-0000-7000-8000-000000000016",
  roomCode: "C1",
  roomName: "Consultório 1",
  queueNumber: "CG-002",
  priorityLevel: "NORMAL",
  status: "IN_PROGRESS",
  checkedInAt: "2026-12-10T11:22:00.000Z",
  calledAt: "2026-12-10T11:40:00.000Z",
  startedAt: "2026-12-10T11:41:00.000Z",
  finishedAt: null,
  checkedInBy: "0193a1b2-0000-7000-8000-000000000017",
  version: 1,
  createdAt: "2026-12-10T11:22:00.000Z",
  updatedAt: "2026-12-10T11:41:00.000Z",
};

/** The card's pills (insignias): rounded-full labels outside the buttons, read as their text. */
function pillTexts(card: HTMLElement): string[] {
  return Array.from(card.querySelectorAll<HTMLElement>("[class*='rounded-full']"))
    .filter((element) => element.closest("button, a") === null)
    .map((element) => (element.textContent ?? "").trim());
}

function renderCard(encounter: EncounterQueueItemDto) {
  render(
    <ActiveEncounterCard
      encounter={encounter}
      nowMs={Date.parse("2026-12-10T11:51:00.000Z")}
      isBusy={false}
      recordHref={`/atendimento/${encounter.id}`}
      openRecordLabel="Abrir prontuário clínico"
      isPsychologist={false}
      isPsychologistOnly={false}
      onTransition={vi.fn()}
    />,
  );
  return screen.getByRole("article", { name: encounter.patientDisplayName });
}

describe("ActiveEncounterCard (09/04, rule of 09/03)", () => {
  it("shows only the status pill for a normal priority, the call number as text", () => {
    const card = renderCard(IN_PROGRESS);

    expect(pillTexts(card)).toEqual(["Em atendimento"]);
    expect(screen.queryByText("Normal")).toBeNull();
    expect(screen.getByText("CG-002")).toBeDefined();
  });

  it("adds the legal priority as the second and last pill", () => {
    const card = renderCard({ ...IN_PROGRESS, priorityLevel: "URGENT" });

    expect(pillTexts(card)).toEqual(["Em atendimento", "Urgência"]);
  });
});
