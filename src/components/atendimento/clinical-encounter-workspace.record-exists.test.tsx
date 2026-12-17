import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderInClinic } from "@/test/render-in-clinic";
import {
  emptySidePanelResponse,
  encounter,
  jsonResponse,
  RECORD_ID,
  RECORD_URL,
} from "@/test/fixtures/clinical-workspace";
import { ClinicalEncounterWorkspace } from "./clinical-encounter-workspace";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));

const EXISTS_MESSAGE =
  "Este prontuário já foi criado em outra janela ou dispositivo. Copie seu texto e recarregue a página.";

/** The record did not exist when this tab opened; another tab created it since. */
function fakeApiWithRecordCreatedElsewhere(): { readonly posts: () => number } {
  let posts = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url === RECORD_URL) return jsonResponse({ data: [] });
      if (url === "/api/v1/clinical-records" && init?.method === "POST") {
        posts += 1;
        return jsonResponse(
          {
            error: { code: "CLINICAL_RECORD_EXISTS", message: EXISTS_MESSAGE, recordId: RECORD_ID },
          },
          409,
        );
      }
      return emptySidePanelResponse(url);
    }),
  );
  return { posts: () => posts };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a second tab whose first save finds the record already created (ticket 03)", () => {
  it("says to copy the text and reload, keeps the text and stops creating the record", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const api = fakeApiWithRecordCreatedElsewhere();
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderInClinic(<ClinicalEncounterWorkspace encounter={encounter} />);
    const subjective = await screen.findByRole("textbox", { name: "S — Subjetivo" });

    await user.type(subjective, "Cefaleia há 3 dias");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(11_000);
    });

    await screen.findByText(`Não salvo: ${EXISTS_MESSAGE}`);
    expect(api.posts()).toBe(1);

    await user.type(subjective, ", pior à noite");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    expect(api.posts()).toBe(1);
    expect(subjective).toHaveProperty("value", "Cefaleia há 3 dias, pior à noite");
    screen.getByText(`Não salvo: ${EXISTS_MESSAGE}`);
  });
});
