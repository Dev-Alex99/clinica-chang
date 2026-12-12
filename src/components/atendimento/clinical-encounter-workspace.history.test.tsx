import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderInClinic } from "@/test/render-in-clinic";
import {
  emptySidePanelResponse,
  encounter,
  jsonResponse,
  PATIENT_ID,
  RECORD_URL,
  SAVE_URL,
  serverDraftRecord,
  SIGN_URL,
} from "@/test/fixtures/clinical-workspace";
import { ClinicalEncounterWorkspace } from "./clinical-encounter-workspace";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));

const HISTORY_URL = `/api/v1/clinical-records?patientId=${PATIENT_ID}&limit=50`;

/** The server's record of this encounter: a draft until the signature arrives. */
function fakeApi(): void {
  let isSigned = false;
  const current = () =>
    isSigned
      ? { ...serverDraftRecord(), status: "SIGNED", signedAt: "2026-12-10T12:30:00.000Z" }
      : serverDraftRecord();
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url === RECORD_URL || url === HISTORY_URL) {
        return jsonResponse({ data: [current()] });
      }
      if (url === SAVE_URL && init?.method === "PATCH") {
        return jsonResponse({ data: current() });
      }
      if (url === SIGN_URL) {
        isSigned = true;
        return jsonResponse({ data: current() });
      }
      return emptySidePanelResponse(url);
    }),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("the history tab after signing (QA 06/08, F13)", () => {
  it("shows this encounter's record as 'Assinado' once it is signed", async () => {
    fakeApi();
    const user = userEvent.setup();
    renderInClinic(<ClinicalEncounterWorkspace encounter={encounter} />);
    await screen.findByRole("textbox", { name: "S — Subjetivo" });
    await user.click(screen.getByRole("tab", { name: /Histórico/ }));
    const history = await screen.findByRole("tabpanel");
    expect(await within(history).findByText("Rascunho")).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Assinar e finalizar…" }));
    const dialog = await screen.findByRole("dialog", { name: "Assinar e finalizar" });
    await user.click(within(dialog).getByRole("button", { name: "Só assinar" }));
    await screen.findByText(/Prontuário assinado com sucesso/);

    expect(await within(history).findByText("Assinado")).toBeTruthy();
    expect(within(history).queryByText("Rascunho")).toBeNull();
  });
});
