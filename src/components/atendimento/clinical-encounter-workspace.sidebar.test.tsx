import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  encounter,
  ENCOUNTER_ID,
  fakeWorkspaceApi,
  PATIENT_ID,
  serverDraftRecord,
} from "@/test/fixtures/clinical-workspace";
import { renderInClinic } from "@/test/render-in-clinic";
import { ClinicalEncounterWorkspace } from "./clinical-encounter-workspace";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));

const EXAMS_URL = `/api/v1/exam-orders?patientId=${PATIENT_ID}`;
const DOCUMENTS_URL = `/api/v1/documents?encounterId=${ENCOUNTER_ID}`;

function requestedUrls(): readonly string[] {
  const fetchMock = vi.mocked(fetch);
  return fetchMock.mock.calls.map(([input]) => String(input));
}

async function openWorkspace() {
  fakeWorkspaceApi({ data: [serverDraftRecord()] });
  const user = userEvent.setup();
  renderInClinic(<ClinicalEncounterWorkspace encounter={encounter} />);
  await screen.findByRole("textbox", { name: "S — Subjetivo" });
  const sidebar = screen.getByRole("complementary", {
    name: "Contexto clínico, exames e documentos",
  });
  return { user, sidebar };
}

afterEach(() => {
  vi.unstubAllGlobals();
  window.localStorage.clear();
});

describe("ClinicalEncounterWorkspace context sidebar (spec 05/10)", () => {
  it("loads only the open panel on entry, and each other panel the first time it is opened", async () => {
    const { user, sidebar } = await openWorkspace();
    await within(sidebar).findByRole("tab", { name: "Histórico (0)" });

    expect(requestedUrls()).not.toContain(EXAMS_URL);
    expect(requestedUrls()).not.toContain(DOCUMENTS_URL);

    await user.click(within(sidebar).getByRole("tab", { name: /^Exames/ }));
    await within(sidebar).findByRole("tab", { name: "Exames (0)" });
    expect(requestedUrls()).toContain(EXAMS_URL);
    expect(requestedUrls()).not.toContain(DOCUMENTS_URL);

    await user.click(within(sidebar).getByRole("tab", { name: /^Documentos/ }));
    await within(sidebar).findByRole("tab", { name: "Documentos (0)" });
    expect(requestedUrls()).toContain(DOCUMENTS_URL);
  });

  it("moves between the tabs with the arrow keys, one Tab stop for the tablist", async () => {
    const { user, sidebar } = await openWorkspace();
    const history = within(sidebar).getByRole("tab", { name: /^Histórico/ });
    expect(history.getAttribute("tabindex")).toBe("0");
    expect(
      within(sidebar)
        .getByRole("tab", { name: /^Exames/ })
        .getAttribute("tabindex"),
    ).toBe("-1");

    history.focus();
    await user.keyboard("{ArrowRight}");

    const exams = within(sidebar).getByRole("tab", { name: /^Exames/ });
    expect(exams.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(exams);
    await user.keyboard("{End}");
    expect(
      within(sidebar).getByRole("tab", { name: "Evolução" }).getAttribute("aria-selected"),
    ).toBe("true");
  });

  it('puts "Recolher painel" in the sidebar\'s own header', async () => {
    const { user, sidebar } = await openWorkspace();

    await user.click(within(sidebar).getByRole("button", { name: "Recolher painel" }));

    await waitFor(() => {
      expect(
        screen.getByRole("button", { name: "Mostrar painel" }).getAttribute("aria-expanded"),
      ).toBe("false");
    });
  });
});
