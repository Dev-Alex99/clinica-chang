import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderInClinic } from "@/test/render-in-clinic";
import { ClinicalEncounterWorkspace } from "./clinical-encounter-workspace";
import {
  emptySidePanelResponse,
  encounter,
  jsonResponse,
  PATIENT_ID,
  RECORD_ID,
  RECORD_URL,
  SAVE_URL,
  serverDraftRecord,
  SUMMARY_URL,
  patientSummary,
} from "@/test/fixtures/clinical-workspace";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));

const PROMOTE_URL = `/api/v1/clinical-records/${RECORD_ID}/promote-code`;
const PROBLEM = {
  id: "0193a1b2-0000-7000-8000-000000000041",
  codeSystem: "CID10",
  code: "R07.4",
  description: "Dor não especificada no peito",
  onsetDate: "2026-12-10",
  notes: null,
} as const;

/** Serves the draft (primary CID R07.4) and answers the promotion with `status`; `calls` lists the writes in order. */
function fakePromotionApi(status: 200 | 201, calls: string[] = []): RequestInit[] {
  const promotions: RequestInit[] = [];
  let promoted = false;
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (url === RECORD_URL) {
        return jsonResponse({ data: [serverDraftRecord()] });
      }
      if (url === SAVE_URL && init?.method === "PATCH") {
        calls.push("save");
        return jsonResponse({
          data: { ...serverDraftRecord(), updatedAt: "2026-12-10T12:05:00.000Z" },
        });
      }
      if (url === PROMOTE_URL && init?.method === "POST") {
        calls.push("promote");
        promotions.push(init);
        promoted = true;
        return jsonResponse(
          {
            data: {
              id: PROBLEM.id,
              patientId: PATIENT_ID,
              cid10Code: PROBLEM.code,
              clinicalStatus: "ACTIVE",
            },
            created: status === 201,
          },
          status,
        );
      }
      if (url === SUMMARY_URL) {
        return jsonResponse({
          data: patientSummary({ medical: { activeProblems: promoted ? [PROBLEM] : [] } }),
        });
      }
      return emptySidePanelResponse(url);
    }),
  );
  return promotions;
}

function problemsStrip(): HTMLElement {
  return screen.getByRole("region", { name: "Condições Crônicas do Paciente" });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Promoting a SOAP code to an active problem (spec 03, D4)", () => {
  it("adds the CID to the active problems with the mouse and shows it in the header without reloading", async () => {
    const promotions = fakePromotionApi(201);
    renderInClinic(<ClinicalEncounterWorkspace encounter={encounter} />);
    await within(problemsStrip()).findByText("Nenhuma condição crônica ativa");

    await userEvent
      .setup()
      .click(await screen.findByRole("button", { name: "Adicionar R07.4 aos problemas ativos" }));

    expect(await within(problemsStrip()).findByText(PROBLEM.description)).toBeDefined();
    expect(promotions).toHaveLength(1);
    expect(JSON.parse(String(promotions[0]?.body))).toEqual({ system: "CID10", code: "R07.4" });
    expect(await screen.findByText("R07.4 adicionado aos problemas ativos.")).toBeDefined();
  });

  it("saves the draft's pending edits before promoting, since the server checks the code is in the saved record (review N1)", async () => {
    const calls: string[] = [];
    fakePromotionApi(201, calls);
    renderInClinic(<ClinicalEncounterWorkspace encounter={encounter} />);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("S — Subjetivo"), " Piora ao esforço.");

    await user.click(
      await screen.findByRole("button", { name: "Adicionar R07.4 aos problemas ativos" }),
    );

    expect(await screen.findByText("R07.4 adicionado aos problemas ativos.")).toBeDefined();
    expect(calls).toEqual(["save", "promote"]);
  });

  it("promotes the focused chip with Alt+Shift+P and says when the problem is already there", async () => {
    const promotions = fakePromotionApi(200);
    renderInClinic(<ClinicalEncounterWorkspace encounter={encounter} />);
    const chip = await screen.findByRole("listitem", { name: /R07\.4/ });

    chip.focus();
    fireEvent.keyDown(chip, { key: "P", code: "KeyP", altKey: true, shiftKey: true });

    expect(await screen.findByText("Já consta nos problemas ativos")).toBeDefined();
    expect(promotions).toHaveLength(1);
    await waitFor(() => {
      expect(within(problemsStrip()).getByText(PROBLEM.description)).toBeDefined();
    });
  });
});
