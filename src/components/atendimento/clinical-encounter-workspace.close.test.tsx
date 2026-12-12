import { fireEvent, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  CLOSE_URL,
  ENCOUNTER_ID,
  emptySidePanelResponse,
  encounter,
  jsonResponse,
  patientSummary,
  RECORD_URL,
  SAVE_URL,
  serverDraftRecord,
  SUMMARY_URL,
} from "@/test/fixtures/clinical-workspace";
import type { CopyForwardProvenance } from "@/lib/clinical/copy-forward";
import { renderInClinic } from "@/test/render-in-clinic";
import { ClinicalEncounterWorkspace } from "./clinical-encounter-workspace";
import type { EncounterWorkspaceData } from "./clinical/types";

const router = vi.hoisted(() => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const NEXT_ENCOUNTER_ID = "0193a1b2-0000-7000-8000-0000000000ff";
const DOCUMENTS_URL = `/api/v1/documents?encounterId=${ENCOUNTER_ID}`;

/** A prescription issued in this encounter, as `GET /api/v1/documents` serializes it. */
function issuedPrescription() {
  return {
    id: "0193a1b2-0000-7000-8000-0000000000d1",
    encounterId: ENCOUNTER_ID,
    patientId: encounter.patient.id,
    professionalId: encounter.professionalId,
    documentType: "PRESCRIPTION",
    verificationCode: "ABCD-1234",
    releasedForReception: true,
    pdfSha256: null,
    issuedAt: "2026-12-10T12:20:00.000Z",
    revokedAt: null,
    revocationReason: null,
    payload: { schemaVersion: 1, body: "Amoxicilina 500 mg", releasedForReception: true },
  };
}

/** The workspace API plus the close endpoint; returns the bodies the close received. */
function fakeApi(
  options: {
    readonly activeProblems?: readonly {
      readonly codeSystem: "CID10" | "CIAP2";
      readonly code: string;
    }[];
    readonly copyForward?: CopyForwardProvenance;
    readonly callNextFailed?: boolean;
  } = {},
): unknown[] {
  const closes: unknown[] = [];
  const record = { ...serverDraftRecord(), copyForward: options.copyForward ?? null };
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
      if (url === DOCUMENTS_URL) {
        return jsonResponse({ data: [issuedPrescription()] });
      }
      if (url === SUMMARY_URL) {
        const activeProblems = (options.activeProblems ?? []).map((problem, index) => ({
          id: `problem-${index}`,
          ...problem,
          description: "Problema ativo",
          onsetDate: null,
          notes: null,
        }));
        return jsonResponse({ data: patientSummary({ medical: { activeProblems } }) });
      }
      if (url === CLOSE_URL) {
        closes.push(JSON.parse(String(init?.body)));
        return jsonResponse({
          data: {
            encounter: { id: ENCOUNTER_ID, status: "FINISHED", version: 4 },
            nextCalled:
              options.callNextFailed === true
                ? null
                : {
                    encounterId: NEXT_ENCOUNTER_ID,
                    queueNumber: "N004",
                    patientDisplayName: "João Souza",
                  },
            callNextFailed: options.callNextFailed === true,
          },
        });
      }
      return emptySidePanelResponse(url);
    }),
  );
  return closes;
}

async function openWorkspace(data: EncounterWorkspaceData = encounter) {
  const user = userEvent.setup();
  renderInClinic(<ClinicalEncounterWorkspace encounter={data} />);
  await user.click(await screen.findByRole("textbox", { name: "S — Subjetivo" }));
  return user;
}

describe("Assinar, finalizar e chamar próximo (spec 03, D10)", () => {
  it("opens with the focus on a safe control: Enter does not sign, and Esc gives the focus back to the trigger (QA F05)", async () => {
    const closes = fakeApi();
    const user = await openWorkspace();
    const trigger = screen.getByRole("button", { name: "Assinar e finalizar…" });

    await user.click(trigger);
    const dialog = await screen.findByRole("dialog", { name: "Assinar e finalizar" });
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Cancelar" }));
    await user.keyboard("{Enter}");

    await vi.waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Assinar e finalizar" })).toBeNull();
    });
    expect(closes).toEqual([]);
    expect(document.activeElement).toBe(trigger);

    await user.click(trigger);
    // jsdom has no Escape-to-cancel: the cancel event is what the browser fires on Escape.
    fireEvent(
      await screen.findByRole("dialog", { name: "Assinar e finalizar" }),
      new Event("cancel", { cancelable: true }),
    );

    await vi.waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Assinar e finalizar" })).toBeNull();
    });
    expect(closes).toEqual([]);
    expect(document.activeElement).toBe(trigger);
  });

  it("opens the one confirmation with Ctrl+Shift+Enter, confirms it and goes home to the called patient", async () => {
    const closes = fakeApi();
    const user = await openWorkspace();

    await user.keyboard("{Control>}{Shift>}{Enter}{/Shift}{/Control}");
    const dialog = await screen.findByRole("dialog", {
      name: "Assinar e finalizar",
    });
    expect(within(dialog).getByText("R07.4")).toBeDefined();
    expect(within(dialog).getByText("Receituário")).toBeDefined();
    await user.click(
      within(dialog).getByRole("button", { name: "Assinar, finalizar e chamar próximo" }),
    );

    await vi.waitFor(() => {
      expect(router.push).toHaveBeenCalledWith(`/atendimento?chamado=${NEXT_ENCOUNTER_ID}`);
    });
    expect(closes).toEqual([
      {
        recordExpectedUpdatedAt: "2026-12-10T12:06:00.000Z",
        encounterVersion: 3,
        followUp: null,
        promotePrimaryCid: false,
        callNext: true,
      },
    ]);
  });

  it("stays on the signed encounter and says so when the next patient could not be called (review I9)", async () => {
    router.push.mockClear();
    fakeApi({ callNextFailed: true });
    const user = await openWorkspace();

    await user.click(screen.getByRole("button", { name: "Assinar e finalizar…" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Assinar e finalizar",
    });
    await user.click(
      within(dialog).getByRole("button", { name: "Assinar, finalizar e chamar próximo" }),
    );

    await screen.findByText(
      "Prontuário assinado e atendimento finalizado, mas não foi possível chamar o próximo paciente. Chame-o pela fila.",
    );
    expect(router.push).not.toHaveBeenCalled();
  });

  it("proposes the specialty's 60-day return when the prontuário names none, and sends it to the reception", async () => {
    const closes = fakeApi();
    const user = await openWorkspace({
      ...encounter,
      specialty: { ...encounter.specialty, defaultFollowUpDays: 60 },
    });

    await user.click(screen.getByRole("button", { name: "Assinar e finalizar…" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Assinar e finalizar",
    });

    expect(within(dialog).getByRole("spinbutton", { name: "Retorno em dias" })).toHaveProperty(
      "value",
      "60",
    );
    expect(
      within(dialog).getByRole("checkbox", { name: "Enviar sugestão à recepção" }),
    ).toHaveProperty("checked", true);
    await user.click(
      within(dialog).getByRole("button", { name: "Assinar, finalizar e chamar próximo" }),
    );

    await vi.waitFor(() => {
      expect(closes).toEqual([expect.objectContaining({ followUp: { days: 60 } })]);
    });
  });

  it("offers to add the primary CID to the active problems, unchecked, only when it is not one already", async () => {
    const closes = fakeApi();
    const user = await openWorkspace();

    await user.click(screen.getByRole("button", { name: "Assinar e finalizar…" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Assinar e finalizar",
    });
    const promote = within(dialog).getByRole("checkbox", {
      name: "Adicionar CID R07.4 aos problemas ativos",
    });
    expect(promote).toHaveProperty("checked", false);
    await user.click(promote);
    await user.click(
      within(dialog).getByRole("button", { name: "Assinar, finalizar e chamar próximo" }),
    );

    await vi.waitFor(() => {
      expect(closes).toEqual([expect.objectContaining({ promotePrimaryCid: true })]);
    });
  });

  it("does not offer the CID when it already is an active problem", async () => {
    fakeApi({ activeProblems: [{ codeSystem: "CID10", code: "R07.4" }] });
    const user = await openWorkspace();

    await user.click(screen.getByRole("button", { name: "Assinar e finalizar…" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Assinar e finalizar",
    });

    expect(within(dialog).queryByRole("checkbox", { name: /aos problemas ativos/ })).toBeNull();
  });

  it("still offers the CID when only a CIAP-2 problem has the same code (review N2)", async () => {
    fakeApi({ activeProblems: [{ codeSystem: "CIAP2", code: "R07.4" }] });
    const user = await openWorkspace();

    await user.click(screen.getByRole("button", { name: "Assinar e finalizar…" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Assinar e finalizar",
    });

    expect(
      within(dialog).getByRole("checkbox", { name: "Adicionar CID R07.4 aos problemas ativos" }),
    ).toBeDefined();
  });

  it("warns about the copied sections not yet reviewed, as the sign modal does, without blocking the close", async () => {
    const closes = fakeApi({
      copyForward: {
        sourceRecordId: "0193a1b2-0000-7000-8000-0000000000c1",
        sections: [
          { key: "subjective", copiedAt: "2026-12-10T12:05:30.000Z", editedAfterCopy: false },
          { key: "assessment", copiedAt: "2026-12-10T12:05:30.000Z", editedAfterCopy: true },
        ],
      },
    });
    const user = await openWorkspace();

    await user.click(screen.getByRole("button", { name: "Assinar e finalizar…" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Assinar e finalizar",
    });
    const warning = within(dialog).getByRole("note", {
      name: "Seções copiadas da última consulta sem revisão",
    });
    expect(
      within(warning)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["S — Subjetivo"]);
    await user.click(
      within(dialog).getByRole("button", { name: "Assinar, finalizar e chamar próximo" }),
    );

    await vi.waitFor(() => {
      expect(closes).toHaveLength(1);
    });
  });

  it("shows no copy warning when nothing was copied", async () => {
    fakeApi();
    const user = await openWorkspace();

    await user.click(screen.getByRole("button", { name: "Assinar e finalizar…" }));
    const dialog = await screen.findByRole("dialog", {
      name: "Assinar e finalizar",
    });

    expect(within(dialog).queryByRole("note")).toBeNull();
  });
});
