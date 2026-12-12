import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  encounter,
  fakeWorkspaceApi,
  PATIENT_ID,
  serverDraftRecord,
} from "@/test/fixtures/clinical-workspace";
import { renderInClinic } from "@/test/render-in-clinic";
import { ClinicalEncounterWorkspace } from "./clinical-encounter-workspace";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));

const OBSERVATIONS_PATH = `/api/v1/patients/${PATIENT_ID}/observations`;

function observationRequests(): number {
  return vi
    .mocked(fetch)
    .mock.calls.filter(([input]) => String(input).startsWith(OBSERVATIONS_PATH)).length;
}

describe("Evolução tab of the workspace (spec 04, D3)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("requests nothing until the doctor opens the tab, then loads the series once", async () => {
    fakeWorkspaceApi({ data: [serverDraftRecord()] });
    const user = userEvent.setup();
    renderInClinic(<ClinicalEncounterWorkspace encounter={encounter} />);

    await screen.findByRole("textbox", { name: "S — Subjetivo" });
    await screen.findByRole("tab", { name: "Histórico (0)" });
    await user.click(screen.getByRole("tab", { name: /^Documentos/ }));
    await screen.findByRole("tab", { name: "Documentos (0)" });
    expect(observationRequests()).toBe(0);

    await user.click(screen.getByRole("tab", { name: "Evolução" }));
    expect(await screen.findByText("Nenhuma observação registrada.")).toBeDefined();
    expect(observationRequests()).toBe(1);

    await user.click(screen.getByRole("tab", { name: "Histórico (0)" }));
    await user.click(screen.getByRole("tab", { name: "Evolução" }));
    expect(observationRequests()).toBe(1);
  });
});
