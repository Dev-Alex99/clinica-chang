import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderInClinic } from "@/test/render-in-clinic";
import { PsychologyEncounterWorkspace } from "./psychology-encounter-workspace";
import type { PsychologyEncounterWorkspaceProps } from "./psychology-encounter-workspace";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));

const ENCOUNTER_ID = "0190a000-0000-7000-8000-000000000021";
const PATIENT_ID = "0190a000-0000-7000-8000-000000000022";
const PSYCHOLOGIST_ID = "0190a000-0000-7000-8000-000000000023";
const RECORD_ID = "0190a000-0000-7000-8000-000000000024";
const RECORDS_URL = `/api/v1/patients/${PATIENT_ID}/psychology-records`;
const RECORD_URL = `/api/v1/psychology-records/${RECORD_ID}`;

const EVOLUTION = "Evolução da sessão (obrigatório)";
const FIELD_MESSAGE = "Use no máximo 20000 caracteres.";
const TOO_LONG_MARK = "LONGO-DEMAIS";

const PROPS: PsychologyEncounterWorkspaceProps = {
  actor: { councilType: "CRP", councilNumber: "03/12345" },
  encounter: {
    id: ENCOUNTER_ID,
    professionalId: PSYCHOLOGIST_ID,
    specialtyId: "0190a000-0000-7000-8000-000000000027",
    status: "IN_PROGRESS",
    version: 2,
    queueNumber: "P-004",
    priorityLevel: "NORMAL",
    checkedInAt: "2026-12-10T12:00:00.000Z",
    startedAt: "2026-12-10T12:10:00.000Z",
    finishedAt: null,
    roomCode: "S2",
    roomName: "Sala 2",
    specialtyName: "Psicologia",
  },
  patient: {
    id: PATIENT_ID,
    fullName: "Maria das Dores",
    socialName: null,
    birthDate: "1990-05-01",
    cpfFormatted: null,
    biologicalSex: "FEMALE",
    phone: "71999990000",
  },
};

const DRAFT = {
  id: RECORD_ID,
  encounterId: ENCOUNTER_ID,
  patientId: PATIENT_ID,
  psychologistId: PSYCHOLOGIST_ID,
  sessionNumber: 1,
  content: {
    schemaVersion: 1,
    sessionNumber: 1,
    demandOrComplaint: "Ansiedade.",
    sessionEvolution: "Acolhimento.",
  },
  multidisciplinarySummary: null,
  status: "DRAFT",
  signedAt: null,
  contentHash: null,
  createdAt: "2026-12-10T12:20:00.000Z",
  updatedAt: "2026-12-10T12:30:00.000Z",
  addendums: [],
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** Refuses an evolution marked as too long, as the API refuses one over its limit (422). */
function fakeApi(saveGate: Promise<void> = Promise.resolve()): void {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === RECORDS_URL && method === "GET") return jsonResponse({ data: [DRAFT] });
      if (url === RECORD_URL && method === "PATCH") {
        await saveGate;
        if (String(init?.body).includes(TOO_LONG_MARK)) {
          return jsonResponse(
            {
              error: {
                code: "VALIDATION_ERROR",
                message: FIELD_MESSAGE,
                details: [{ path: "content.sessionEvolution", message: FIELD_MESSAGE }],
              },
            },
            422,
          );
        }
        return jsonResponse({ data: DRAFT });
      }
      return jsonResponse({ data: [] });
    }),
  );
}

function describedText(element: HTMLElement): string {
  const ids = (element.getAttribute("aria-describedby") ?? "").split(/\s+/);
  return ids.map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
}

async function openWorkspace() {
  const user = userEvent.setup();
  renderInClinic(<PsychologyEncounterWorkspace {...PROPS} />);
  const evolution = await screen.findByRole("textbox", { name: EVOLUTION });
  return { user, evolution };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("a psychology draft save the API refuses field by field (QA 08/02)", () => {
  it("marks the field, links its message and focuses it after «Salvar rascunho»", async () => {
    fakeApi();
    const { user, evolution } = await openWorkspace();

    await user.type(evolution, ` ${TOO_LONG_MARK}`);
    await user.click(screen.getByRole("button", { name: "Salvar rascunho" }));

    await waitFor(() => expect(evolution.getAttribute("aria-invalid")).toBe("true"));
    expect(describedText(evolution)).toContain(FIELD_MESSAGE);
    expect(document.activeElement).toBe(evolution);

    await user.type(evolution, "x");

    expect(evolution.getAttribute("aria-invalid")).toBeNull();
    expect(screen.queryByText(FIELD_MESSAGE)).toBeNull();
  });

  it("keeps the focus on «Salvar rascunho» pressed with Enter when the save succeeds", async () => {
    let release = (): void => undefined;
    fakeApi(new Promise((resolve) => (release = resolve)));
    const { user } = await openWorkspace();
    const save = screen.getByRole("button", { name: "Salvar rascunho" });

    save.focus();
    await user.keyboard("{Enter}");

    await screen.findByText("Salvando...");
    expect(save.getAttribute("aria-disabled")).toBe("true");
    expect(save.hasAttribute("disabled")).toBe(false);
    release();
    await screen.findByText("Rascunho salvo com sucesso.");
    expect(document.activeElement).toBe(save);
  });
});
