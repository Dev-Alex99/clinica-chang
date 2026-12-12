import { screen, waitFor, within } from "@testing-library/react";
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
const SIGN_URL = `/api/v1/psychology-records/${RECORD_ID}/sign`;

const props: PsychologyEncounterWorkspaceProps = {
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

function draftRecord(demandOrComplaint: string, sessionEvolution: string) {
  return {
    id: RECORD_ID,
    encounterId: ENCOUNTER_ID,
    patientId: PATIENT_ID,
    psychologistId: PSYCHOLOGIST_ID,
    sessionNumber: 1,
    content: { schemaVersion: 1, sessionNumber: 1, demandOrComplaint, sessionEvolution },
    multidisciplinarySummary: null,
    status: "DRAFT",
    signedAt: null,
    contentHash: null,
    createdAt: "2026-12-10T12:20:00.000Z",
    updatedAt: "2026-12-10T12:30:00.000Z",
    addendums: [],
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

interface SentRequest {
  readonly method: string;
  readonly url: string;
  readonly body: unknown;
}

/** No record yet for this encounter: the first save creates it. */
function fakeApi(): SentRequest[] {
  const sent: SentRequest[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : null;
      sent.push({ method, url, body });
      if (url === RECORDS_URL && method === "GET") {
        return jsonResponse({ data: [] });
      }
      if (url === RECORDS_URL && method === "POST") {
        return jsonResponse({ data: draftRecord("Ansiedade no trabalho.", "") }, 201);
      }
      if (url === SIGN_URL) {
        return jsonResponse({ error: { code: "UNEXPECTED", message: "Não esperado." } }, 500);
      }
      return jsonResponse({ data: [] });
    }),
  );
  return sent;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("PsychologyEncounterWorkspace: required fields are asked only to sign", () => {
  it("saves a draft that has only the demand, and shows no required-field message", async () => {
    const sent = fakeApi();
    const user = userEvent.setup();
    renderInClinic(<PsychologyEncounterWorkspace {...props} />);

    await user.type(
      await screen.findByRole("textbox", { name: /Demanda \/ queixa/ }),
      "Ansiedade no trabalho.",
    );
    await user.click(screen.getByRole("button", { name: "Salvar rascunho" }));

    expect(await screen.findByText("Rascunho salvo com sucesso.")).toBeTruthy();
    const created = sent.find(
      (request) => request.method === "POST" && request.url === RECORDS_URL,
    );
    expect(created?.body).toMatchObject({
      content: { demandOrComplaint: "Ansiedade no trabalho.", sessionEvolution: "" },
    });
    expect(screen.queryByText(/campos obrigatórios/)).toBeNull();
  });

  it("refuses to sign without the evolution, naming only the evolution, once", async () => {
    const sent = fakeApi();
    const user = userEvent.setup();
    renderInClinic(<PsychologyEncounterWorkspace {...props} />);

    await user.type(
      await screen.findByRole("textbox", { name: /Demanda \/ queixa/ }),
      "Ansiedade no trabalho.",
    );
    await user.click(screen.getByRole("button", { name: "Assinar e finalizar…" }));
    const dialog = screen.getByRole("dialog", { name: "Assinar o registro da sessão?" });
    await user.click(within(dialog).getByRole("button", { name: "Só assinar" }));

    const messages = await screen.findAllByText(/Para assinar, preencha/);
    expect(messages).toHaveLength(1);
    expect(messages[0]?.textContent).toBe("Para assinar, preencha: Evolução da sessão.");
    expect(sent.some((request) => request.url === SIGN_URL)).toBe(false);
  });

  it("clears the previous message when another action starts", async () => {
    fakeApi();
    const user = userEvent.setup();
    renderInClinic(<PsychologyEncounterWorkspace {...props} />);

    await user.type(
      await screen.findByRole("textbox", { name: /Demanda \/ queixa/ }),
      "Ansiedade no trabalho.",
    );
    await user.click(screen.getByRole("button", { name: "Assinar e finalizar…" }));
    await user.click(
      within(screen.getByRole("dialog", { name: "Assinar o registro da sessão?" })).getByRole(
        "button",
        { name: "Só assinar" },
      ),
    );
    await screen.findByText(/Para assinar, preencha/);

    await user.click(screen.getByRole("button", { name: "Assinar e finalizar…" }));
    await waitFor(() => {
      expect(screen.queryByText(/Para assinar, preencha/)).toBeNull();
    });
  });
});
