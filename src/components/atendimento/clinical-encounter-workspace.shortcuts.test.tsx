import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { encounter, fakeWorkspaceApi, serverDraftRecord } from "@/test/fixtures/clinical-workspace";
import { renderInClinic } from "@/test/render-in-clinic";
import { ClinicalEncounterWorkspace } from "./clinical-encounter-workspace";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));

async function openWorkspace() {
  fakeWorkspaceApi({ data: [serverDraftRecord()] });
  const user = userEvent.setup();
  renderInClinic(<ClinicalEncounterWorkspace encounter={encounter} />);
  const subjective = await screen.findByRole("textbox", { name: "S — Subjetivo" });
  await user.click(subjective);
  return user;
}

describe("ClinicalEncounterWorkspace keyboard shortcuts", () => {
  it("moves between S, O, A and P with Alt+1…Alt+4", async () => {
    const user = await openWorkspace();

    await user.keyboard("{Alt>}4{/Alt}");
    expect(document.activeElement).toBe(
      screen.getByRole("textbox", { name: "P — Plano Terapêutico" }),
    );
    await user.keyboard("{Alt>}2{/Alt}");
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "O — Objetivo" }));
  });

  it("goes to the CID search with Alt+D and to the vital signs with Alt+V", async () => {
    const user = await openWorkspace();

    await user.keyboard("{Alt>}d{/Alt}");
    expect(document.activeElement).toBe(
      screen.getByRole("combobox", { name: "Buscar CID-10 ou CIAP-2" }),
    );
    await user.keyboard("{Alt>}v{/Alt}");
    expect(document.activeElement).toBe(
      screen.getByRole("spinbutton", { name: "PA Sistólica (mmHg)" }),
    );
  });

  it("opens an exam request in the documents tab with Alt+E", async () => {
    const user = await openWorkspace();

    await user.keyboard("{Alt>}e{/Alt}");

    expect(screen.getByRole("tab", { name: /^Documentos/ }).getAttribute("aria-selected")).toBe(
      "true",
    );
    expect(screen.getByRole("combobox", { name: "Tipo de Documento" })).toHaveProperty(
      "value",
      "EXAM_REQUEST",
    );
    await waitFor(() => {
      expect(document.activeElement).toBe(
        screen.getByRole("combobox", { name: "Buscar exame no catálogo" }),
      );
    });
  });
});
