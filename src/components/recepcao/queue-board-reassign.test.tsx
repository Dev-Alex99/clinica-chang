import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { ReassignForm } from "./queue-board-reassign";
import type { ReassignDraft } from "./queue-board-reassign";
import type { ClinicCatalogDto } from "./types";

const CATALOG: ClinicCatalogDto = {
  specialties: [],
  rooms: [{ id: "r1", code: "C1", namePt: "Consultório 1", roomType: "GENERAL" }],
  professionals: [
    {
      id: "p1",
      userId: "u1",
      displayName: "Dr. Carlos Chang",
      councilType: "CRM",
      councilNumber: "1234",
      councilUf: "BA",
      defaultRoomId: "r1",
      signatureTitlePt: "Médico",
      specialtyIds: [],
    },
  ],
};

const DRAFT: ReassignDraft = {
  encounterId: "e1",
  version: 1,
  professionalId: "p1",
  roomId: "r1",
  priorityLevel: "NORMAL",
};

/** A queue card that opens "Encaminhar" in place of its actions, as the board does. */
function Card() {
  const [draft, setDraft] = useState<ReassignDraft | null>(null);
  return (
    <article tabIndex={0} aria-label="CG-001 Maria Souza" data-queue-card="e1">
      {draft === null ? (
        <button type="button" data-reassign-opener onClick={() => setDraft(DRAFT)}>
          Encaminhar
        </button>
      ) : (
        <ReassignForm
          draft={draft}
          catalog={CATALOG}
          busy={false}
          onChange={setDraft}
          onCancel={() => setDraft(null)}
          onSubmit={vi.fn()}
        />
      )}
    </article>
  );
}

describe("ReassignForm (Encaminhar on a queue card)", () => {
  it("moves focus to its first field on open and back to its button on close", async () => {
    const user = userEvent.setup();
    render(<Card />);

    await user.click(screen.getByRole("button", { name: "Encaminhar" }));
    expect(document.activeElement).toBe(screen.getByRole("combobox", { name: "Profissional" }));

    await user.click(screen.getByRole("button", { name: "Voltar" }));
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Encaminhar" }));
  });

  it("closes on Escape and gives the focus back to its button (08/05, D18)", async () => {
    const user = userEvent.setup();
    render(<Card />);

    await user.click(screen.getByRole("button", { name: "Encaminhar" }));
    await user.keyboard("{Escape}");

    expect(screen.queryByRole("form", { name: "Encaminhar" })).toBeNull();
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Encaminhar" }));
  });

  it("is the app's form, never validated by the browser", async () => {
    const user = userEvent.setup();
    render(<Card />);

    await user.click(screen.getByRole("button", { name: "Encaminhar" }));

    expect(screen.getByRole("form", { name: "Encaminhar" }).hasAttribute("novalidate")).toBe(true);
  });
});
