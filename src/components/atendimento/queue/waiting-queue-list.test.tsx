import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { EncounterQueueItemDto } from "../doctor-queue-schemas";
import { WaitingQueueList } from "./waiting-queue-list";

const BASE: EncounterQueueItemDto = {
  id: "0193a1b2-0000-7000-8000-000000000021",
  appointmentId: null,
  patientId: "0193a1b2-0000-7000-8000-000000000012",
  patientDisplayName: "José Pereira",
  patientAgeLabel: "42 anos",
  appointmentType: "FOLLOW_UP",
  receptionNote: null,
  triage: { recorded: false, chiefComplaintPreview: null, flags: [] },
  professionalId: "0193a1b2-0000-7000-8000-000000000013",
  professionalName: "Dr. João Chang",
  specialtyId: "0193a1b2-0000-7000-8000-000000000015",
  specialtyCode: "CLINICA_GERAL",
  specialtyName: "Clínica Geral",
  roomId: "0193a1b2-0000-7000-8000-000000000016",
  roomCode: "C1",
  roomName: "Consultório 1",
  queueNumber: "CG-001",
  priorityLevel: "URGENT",
  status: "WAITING",
  checkedInAt: "2026-12-10T12:00:00.000Z",
  calledAt: null,
  startedAt: null,
  finishedAt: null,
  checkedInBy: "0193a1b2-0000-7000-8000-000000000017",
  version: 1,
  createdAt: "2026-12-10T12:00:00.000Z",
  updatedAt: "2026-12-10T12:00:00.000Z",
};

const SECOND: EncounterQueueItemDto = {
  ...BASE,
  id: "0193a1b2-0000-7000-8000-000000000022",
  patientDisplayName: "Ana Lima",
  queueNumber: "CG-002",
  priorityLevel: "NORMAL",
  appointmentType: "FIRST_VISIT",
  checkedInAt: "2026-12-10T12:30:00.000Z",
};

/** The row's pills (insignias): rounded-full labels outside the buttons, read as their text. */
function pillTexts(row: HTMLElement): string[] {
  return Array.from(row.querySelectorAll<HTMLElement>("[class*='rounded-full']"))
    .filter((element) => element.closest("button") === null)
    .map((element) => (element.textContent ?? "").trim());
}

describe("WaitingQueueList (09/03)", () => {
  it("keeps at most two pills per row and shows the rest of the visit as text", () => {
    render(
      <WaitingQueueList
        encounters={[BASE, SECOND]}
        nowMs={Date.parse("2026-12-10T12:40:00.000Z")}
        highlightedIds={new Set([SECOND.id])}
        pendingActionId={null}
        onTransition={vi.fn()}
      />,
    );
    const [first, second] = within(
      screen.getByRole("region", { name: "Próximos na fila" }),
    ).getAllByRole("listitem");
    if (first === undefined || second === undefined) {
      throw new Error("expected two rows");
    }

    expect(pillTexts(first)).toEqual(["Urgência"]);
    expect(pillTexts(second)).toEqual(["Novo"]);
    for (const fact of ["Clínica Geral", "Consultório 1", "Check-in 09:00", "42 anos", "Retorno"]) {
      expect(within(first).getByText(fact)).toBeDefined();
    }
    expect(within(first).getByText("há 40 min")).toBeDefined();
    expect(within(first).getByText(/espera longa/)).toBeDefined();
    expect(within(second).getByText("há 10 min")).toBeDefined();
    expect(within(second).queryByText("Normal")).toBeNull();
  });
});
