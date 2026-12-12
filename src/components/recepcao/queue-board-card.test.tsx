import { fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { QueueEncounterCard } from "./queue-board-card";
import { useReceptionTriage } from "./reception-triage";
import type { EncounterQueueItemDto } from "./types";

const ENCOUNTER: EncounterQueueItemDto = {
  id: "0193a6f2-5b1e-7c3d-9e4f-1a2b3c4d5e6f",
  appointmentId: null,
  patientId: "0193a6f2-0000-7000-8000-000000000001",
  patientDisplayName: "Maria Souza",
  patientAgeLabel: "38 anos",
  appointmentType: "WALK_IN",
  receptionNote: null,
  triage: { recorded: false, chiefComplaintPreview: null, flags: [] },
  professionalId: "p1",
  professionalName: "Dr. Carlos Chang",
  specialtyId: "s1",
  specialtyCode: "CG",
  specialtyName: "Clínica Geral",
  roomId: "r1",
  roomCode: "C1",
  roomName: "Consultório 1",
  queueNumber: "CG-001",
  priorityLevel: "NORMAL",
  status: "WAITING",
  checkedInAt: "2026-12-12T12:00:00.000Z",
  calledAt: null,
  startedAt: null,
  finishedAt: null,
  checkedInBy: "u1",
  version: 1,
};

const NOW = Date.parse("2026-12-12T12:20:00.000Z");

function CardWithTriage({
  onTransition,
}: {
  readonly onTransition: (status: "NO_SHOW" | "CANCELLED") => void;
}) {
  const triage = useReceptionTriage(true, vi.fn());
  return (
    <>
      <QueueEncounterCard
        encounter={ENCOUNTER}
        nowMs={NOW}
        busy={false}
        triage={triage}
        onForward={vi.fn()}
        onTransition={onTransition}
      />
      {triage.dialog}
    </>
  );
}

function stubTriageApi(): void {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(
      async () =>
        new Response(JSON.stringify({ data: { triage: null, asksHeadCircumference: false } }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
    ),
  );
}

describe("QueueEncounterCard (spec 05, ticket 03)", () => {
  it("shows one primary action, Triagem beside it, and keeps Faltou and Cancelar in the menu", () => {
    render(<CardWithTriage onTransition={vi.fn()} />);
    const card = screen.getByRole("article", { name: /Maria Souza/ });

    const visible = within(card)
      .getAllByRole("button")
      .map((button) => button.getAttribute("aria-label") ?? button.textContent);
    expect(visible).toEqual(["Triagem", "Encaminhar", "Mais ações para Maria Souza"]);
    const primary = within(card)
      .getAllByRole("button")
      .filter((button) => button.className.includes("bg-primary-600"));
    expect(primary.map((button) => button.textContent)).toEqual(["Encaminhar"]);
    expect(within(card).getByText("Aguardando")).toBeDefined();
    expect(within(card).getByText("há 20 min")).toBeDefined();
  });

  it("asks for confirmation before marking a no-show from the menu", async () => {
    const onTransition = vi.fn();
    const user = userEvent.setup();
    render(<CardWithTriage onTransition={onTransition} />);

    await user.click(screen.getByRole("button", { name: "Mais ações para Maria Souza" }));
    await user.click(screen.getByRole("menuitem", { name: "Marcar falta", hidden: true }));

    const dialog = screen.getByRole("dialog", { name: "Marcar falta de Maria Souza?" });
    expect(onTransition).not.toHaveBeenCalled();
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Voltar" }));

    await user.click(within(dialog).getByRole("button", { name: "Marcar falta" }));

    expect(onTransition).toHaveBeenCalledWith("NO_SHOW");
    expect(screen.queryByRole("dialog", { name: "Marcar falta de Maria Souza?" })).toBeNull();
  });

  it("opens the triage with Alt+T on the focused card", async () => {
    stubTriageApi();
    render(<CardWithTriage onTransition={vi.fn()} />);
    const card = screen.getByRole("article", { name: /Maria Souza/ });

    card.focus();
    fireEvent.keyDown(card, { key: "t", code: "KeyT", altKey: true });

    expect(await screen.findByRole("dialog", { name: "Triagem — Maria Souza" })).toBeDefined();
  });
});
