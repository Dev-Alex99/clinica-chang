import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { encounter, fakeWorkspaceApi, serverDraftRecord } from "@/test/fixtures/clinical-workspace";
import { renderInClinic } from "@/test/render-in-clinic";
import { ClinicalEncounterWorkspace } from "./clinical-encounter-workspace";
import type * as DocumentsPanelModule from "./clinical/documents-panel";
import type * as ExamsPanelModule from "./clinical/exams-panel";
import type * as HistoryPanelModule from "./clinical/history-panel";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));

/**
 * Render counters for the side panels (the render-budget exception of CODING_STANDARDS §5.3).
 * Each counter wraps the real panel and renders it
 * unchanged, so it counts only the renders a parent triggers: the panels are not memoized
 * themselves, so every render of `ContextSidebar` also renders all three of them.
 */
const renders = vi.hoisted(() => ({ history: 0, exams: 0, documents: 0 }));

vi.mock("./clinical/history-panel", async (importOriginal) => {
  const actual = await importOriginal<typeof HistoryPanelModule>();
  return {
    ...actual,
    HistoryPanel: function CountedHistoryPanel(props: ComponentProps<typeof actual.HistoryPanel>) {
      renders.history += 1;
      return <actual.HistoryPanel {...props} />;
    },
  };
});

vi.mock("./clinical/exams-panel", async (importOriginal) => {
  const actual = await importOriginal<typeof ExamsPanelModule>();
  return {
    ...actual,
    ExamsPanel: function CountedExamsPanel(props: ComponentProps<typeof actual.ExamsPanel>) {
      renders.exams += 1;
      return <actual.ExamsPanel {...props} />;
    },
  };
});

vi.mock("./clinical/documents-panel", async (importOriginal) => {
  const actual = await importOriginal<typeof DocumentsPanelModule>();
  return {
    ...actual,
    DocumentsPanel: function CountedDocumentsPanel(
      props: ComponentProps<typeof actual.DocumentsPanel>,
    ) {
      renders.documents += 1;
      return <actual.DocumentsPanel {...props} />;
    },
  };
});

beforeEach(() => {
  renders.history = 0;
  renders.exams = 0;
  renders.documents = 0;
});

describe("ClinicalEncounterWorkspace render budget", () => {
  it("typing 20 characters in S does not re-render the context sidebar or its panels", async () => {
    fakeWorkspaceApi({ data: [serverDraftRecord()] });
    const user = userEvent.setup();

    renderInClinic(<ClinicalEncounterWorkspace encounter={encounter} />);
    const subjective = await screen.findByRole("textbox", { name: "S — Subjetivo" });
    // Every panel was opened once (they mount on first open), loaded and reported its count:
    // the sidebar is at rest with all three mounted.
    await screen.findByRole("tab", { name: "Histórico (0)" });
    await user.click(screen.getByRole("tab", { name: /^Exames/ }));
    await screen.findByRole("tab", { name: "Exames (0)" });
    await user.click(screen.getByRole("tab", { name: /^Documentos/ }));
    await screen.findByRole("tab", { name: "Documentos (0)" });
    renders.history = 0;
    renders.exams = 0;
    renders.documents = 0;

    await user.type(subjective, " irradiando p/ braço");

    expect(subjective).toHaveProperty("value", "Dor torácica há dois dias irradiando p/ braço");
    expect(renders).toEqual({ history: 0, exams: 0, documents: 0 });
    screen.getByText("Alterações não salvas");
  });
});
