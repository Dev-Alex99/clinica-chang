import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CLOSE_URL,
  ENCOUNTER_ID,
  emptySidePanelResponse,
  encounter,
  jsonResponse,
  RECORD_URL,
  SAVE_URL,
  serverDraftRecord,
} from "@/test/fixtures/clinical-workspace";
import { renderInClinic } from "@/test/render-in-clinic";
import { ClinicalEncounterWorkspace } from "./clinical-encounter-workspace";

const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const IMMUNOTHERAPY_URL = `/api/v1/encounters/${ENCOUNTER_ID}/immunotherapy`;
const NOW = new Date("2026-12-10T12:10:00.000Z"); // 09:10 in Bahia

/** The workspace API with a dose of this encounter still in observation until 09:40. */
function fakeApi(): unknown[] {
  const closes: unknown[] = [];
  const record = serverDraftRecord();
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url === RECORD_URL) {
        return jsonResponse({ data: [record] });
      }
      if (url === SAVE_URL && init?.method === "PATCH") {
        return jsonResponse({ data: record });
      }
      if (url === IMMUNOTHERAPY_URL) {
        return jsonResponse({
          data: {
            pendingReactions: [
              {
                doseId: "0193a1b2-0000-7000-8000-0000000000d1",
                observationEndsAt: "2026-12-10T12:40:00.000Z",
              },
            ],
            nextDoseDate: "2026-12-17",
          },
        });
      }
      if (url === CLOSE_URL) {
        closes.push(JSON.parse(String(init?.body)));
        return jsonResponse({
          data: {
            encounter: { id: ENCOUNTER_ID, status: "FINISHED", version: 4 },
            nextCalled: null,
            callNextFailed: false,
          },
        });
      }
      return emptySidePanelResponse(url);
    }),
  );
  return closes;
}

describe("One-click close with immunotherapy in observation (spec 04, D7)", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("warns that the observation is running without blocking, and proposes the next application as the return", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, now: NOW });
    const closes = fakeApi();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderInClinic(<ClinicalEncounterWorkspace encounter={encounter} />);
    await user.click(await screen.findByRole("textbox", { name: "S — Subjetivo" }));

    await user.click(screen.getByRole("button", { name: "Assinar, finalizar e chamar próximo" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Assinar, finalizar e chamar próximo",
    });

    const warning = within(dialog).getByRole("note", { name: "Imunoterapia em observação" });
    expect(warning.textContent).toContain("Paciente em observação até 09:40");
    expect(within(dialog).getByRole("spinbutton", { name: "Retorno em dias" })).toHaveProperty(
      "value",
      "7",
    );
    within(dialog).getByText("Próxima aplicação de imunoterapia: 17/12/2026");
    await user.click(
      within(dialog).getByRole("button", { name: "Assinar, finalizar e chamar próximo" }),
    );

    await vi.waitFor(() => {
      expect(closes).toEqual([expect.objectContaining({ followUp: { days: 7 } })]);
    });
  });
});
