import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { createDraftStore } from "./draft-store";
import { emptyDraft } from "./soap-draft";
import { TriageCard } from "./triage-card";

const ENCOUNTER_ID = "0193a6f2-5b1e-7c3d-9e4f-1a2b3c4d5e6f";
const TRIAGE_ID = "0193a6f2-0000-7000-8000-000000000001";

function stubTriage(triage: unknown): void {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input) => {
      const body = String(input) === `/api/v1/encounters/${ENCOUNTER_ID}/triage` ? { data: { triage, asksHeadCircumference: false } } : {};
      return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
    }),
  );
}

describe("TriageCard (spec 03, D3)", () => {
  it("shows who collected the triage and when, and copies its values into the draft with the triage id", async () => {
    stubTriage({
      id: TRIAGE_ID,
      encounterId: ENCOUNTER_ID,
      chiefComplaint: "Febre há 2 dias",
      recordedAt: "2026-12-10T12:12:00.000Z",
      recordedByName: "Maria Souza",
      updatedAt: "2026-12-10T12:12:00.000Z",
      lockedAt: null,
      vitalSigns: { bpSystolic: 150, bpDiastolic: 95, temperatureC: 38.2 },
      flags: ["BP_HIGH", "FEVER"],
    });
    const store = createDraftStore(emptyDraft("CLINICA_GERAL"));
    store.updateField("vitalSigns", () => ({ weightKg: 70, bpSystolic: 120 }));
    const user = userEvent.setup();
    render(<TriageCard store={store} encounterId={ENCOUNTER_ID} disabled={false} />);

    expect(await screen.findByText("Coletado na recepção às 09:12 por Maria Souza")).toBeDefined();
    expect(screen.getByText("Febre")).toBeDefined();
    await user.click(screen.getByRole("button", { name: "Usar no prontuário" }));

    expect(store.getSnapshot().vitalSigns).toEqual({
      weightKg: 70,
      bpSystolic: 150,
      bpDiastolic: 95,
      temperatureC: 38.2,
      triageId: TRIAGE_ID,
    });
    expect(screen.getByText("Valores da triagem no prontuário.")).toBeDefined();
  });

  it("shows nothing when reception recorded no triage", async () => {
    stubTriage(null);
    const store = createDraftStore(emptyDraft("CLINICA_GERAL"));
    const { container } = render(<TriageCard store={store} encounterId={ENCOUNTER_ID} disabled={false} />);
    await vi.waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalled());
    expect(container.textContent).toBe("");
  });
});
