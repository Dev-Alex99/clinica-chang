import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderInClinic } from "@/test/render-in-clinic";
import {
  emptySidePanelResponse,
  encounter,
  jsonResponse,
  RECORD_URL,
  SAVE_URL,
  serverDraftRecord,
} from "@/test/fixtures/clinical-workspace";
import { ClinicalEncounterWorkspace } from "./clinical-encounter-workspace";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));

const SYSTOLIC = "PA Sistólica (mmHg)";
const FIELD_MESSAGE = "Informe um valor menor ou igual a 350.";
const SUMMARY_MESSAGE = "PA Sistólica (mmHg): informe um valor menor ou igual a 350";

/** Refuses a systolic pressure above 350 as the API does (422 with `details`). */
function fakeApi(saveGate: Promise<void> = Promise.resolve()): void {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url === RECORD_URL) return jsonResponse({ data: [serverDraftRecord()] });
      if (url === SAVE_URL && init?.method === "PATCH") {
        await saveGate;
        const body: unknown = JSON.parse(String(init.body));
        const systolic =
          typeof body === "object" && body !== null && "vitalSigns" in body
            ? JSON.stringify(body.vitalSigns)
            : "";
        if (systolic.includes('"bpSystolic":999')) {
          return jsonResponse(
            {
              error: {
                code: "VALIDATION_ERROR",
                message: SUMMARY_MESSAGE,
                details: [{ path: "vitalSigns.bpSystolic", message: FIELD_MESSAGE }],
              },
            },
            422,
          );
        }
        return jsonResponse({ data: serverDraftRecord() });
      }
      return emptySidePanelResponse(url);
    }),
  );
}

async function openWorkspace(options: Parameters<typeof userEvent.setup>[0] = {}) {
  const user = userEvent.setup(options);
  renderInClinic(<ClinicalEncounterWorkspace encounter={encounter} />);
  await screen.findByRole("textbox", { name: "S — Subjetivo" });
  return user;
}

function describedText(element: HTMLElement): string {
  const ids = (element.getAttribute("aria-describedby") ?? "").split(/\s+/);
  return ids.map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a draft save the API refuses field by field (QA 08/02)", () => {
  it("marks the field, links its pt-BR message and focuses it after «Salvar rascunho»", async () => {
    fakeApi();
    const user = await openWorkspace();
    const systolic = screen.getByRole("spinbutton", { name: SYSTOLIC });

    await user.type(systolic, "999");
    await user.click(screen.getByRole("button", { name: "Salvar rascunho" }));

    await waitFor(() => expect(systolic.getAttribute("aria-invalid")).toBe("true"));
    expect(describedText(systolic)).toContain(FIELD_MESSAGE);
    expect(document.activeElement).toBe(systolic);
  });

  it("does the same on Ctrl+S, and clears the mark and «Não salvo» once corrected", async () => {
    fakeApi();
    const user = await openWorkspace();
    const systolic = screen.getByRole("spinbutton", { name: SYSTOLIC });

    await user.type(systolic, "999");
    await user.keyboard("{Control>}s{/Control}");

    await waitFor(() => expect(systolic.getAttribute("aria-invalid")).toBe("true"));
    expect(document.activeElement).toBe(systolic);
    await screen.findByText(`Não salvo: ${FIELD_MESSAGE}`);

    await user.clear(systolic);
    await user.type(systolic, "120");

    expect(systolic.getAttribute("aria-invalid")).toBeNull();
    expect(screen.queryByText(/^Não salvo:/)).toBeNull();
    expect(screen.queryByText(FIELD_MESSAGE)).toBeNull();
  });

  it("keeps the focus on «Salvar rascunho» pressed with Enter when the save succeeds", async () => {
    let release = (): void => undefined;
    fakeApi(new Promise((resolve) => (release = resolve)));
    const user = await openWorkspace();
    const save = screen.getByRole("button", { name: "Salvar rascunho" });

    save.focus();
    await user.keyboard("{Enter}");

    await screen.findByText("Salvando...");
    expect(save.getAttribute("aria-disabled")).toBe("true");
    expect(save.hasAttribute("disabled")).toBe(false);
    expect(document.activeElement).toBe(save);
    release();
    await screen.findByText("Rascunho do prontuário salvo com sucesso.");
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Salvar rascunho" }));
  });

  it("marks the field on an autosave without moving the focus", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fakeApi();
    const user = await openWorkspace({ advanceTimers: vi.advanceTimersByTime });
    const systolic = screen.getByRole("spinbutton", { name: SYSTOLIC });
    const subjective = screen.getByRole("textbox", { name: "S — Subjetivo" });

    await user.type(systolic, "999");
    await user.click(subjective);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(11_000);
    });

    await waitFor(() => expect(systolic.getAttribute("aria-invalid")).toBe("true"));
    expect(document.activeElement).toBe(subjective);
  });
});
