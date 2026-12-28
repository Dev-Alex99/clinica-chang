import { act, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderInClinic } from "@/test/render-in-clinic";
import { PsychologyEncounterWorkspace } from "./psychology-encounter-workspace";
import type { PsychologyEncounterWorkspaceProps } from "./psychology-encounter-workspace";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));

const ENCOUNTER_ID = "0190a000-0000-7000-8000-000000000101";
const PATIENT_ID = "0190a000-0000-7000-8000-000000000102";
const PSYCHOLOGIST_ID = "0190a000-0000-7000-8000-000000000103";
const RECORD_ID = "0190a000-0000-7000-8000-000000000104";

const RECORDS_URL = `/api/v1/patients/${PATIENT_ID}/psychology-records`;
const PATCH_URL = `/api/v1/psychology-records/${RECORD_ID}`;
const KEY_UNAVAILABLE_MESSAGE =
  "As notas de psicologia estão temporariamente indisponíveis. Avise a administração.";
const SERVICE_UNAVAILABLE_MESSAGE =
  "O sistema está temporariamente indisponível. Aguarde alguns segundos e tente novamente.";

const props: PsychologyEncounterWorkspaceProps = {
  actor: { councilType: "CRP", councilNumber: "03/12345" },
  encounter: {
    id: ENCOUNTER_ID,
    professionalId: PSYCHOLOGIST_ID,
    specialtyId: "0190a000-0000-7000-8000-000000000107",
    status: "IN_PROGRESS",
    version: 2,
    queueNumber: "P-009",
    priorityLevel: "NORMAL",
    checkedInAt: "2026-12-28T12:00:00.000Z",
    startedAt: "2026-12-28T12:10:00.000Z",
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

function draftRecord(evolution = "Acolhimento inicial.") {
  return {
    id: RECORD_ID,
    encounterId: ENCOUNTER_ID,
    patientId: PATIENT_ID,
    psychologistId: PSYCHOLOGIST_ID,
    sessionNumber: 1,
    content: {
      schemaVersion: 1,
      sessionNumber: 1,
      demandOrComplaint: "Ansiedade.",
      sessionEvolution: evolution,
    },
    multidisciplinarySummary: null,
    status: "DRAFT",
    signedAt: null,
    contentHash: null,
    createdAt: "2026-12-28T12:20:00.000Z",
    updatedAt: "2026-12-28T12:30:00.000Z",
    addendums: [],
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function fakeApiOnSave(saveHandler: () => Response): { readonly saves: () => number } {
  let saves = 0;
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === RECORDS_URL && method === "GET") {
        return jsonResponse({ data: [draftRecord()] });
      }
      if (url === PATCH_URL && method === "PATCH") {
        saves += 1;
        return saveHandler();
      }
      if (url.startsWith("/api/v1/psychology-records/carry-over")) {
        return jsonResponse({ data: null });
      }
      return jsonResponse({ data: [] });
    }),
  );
  return { saves: () => saves };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("psychology autosave under PSYCHOLOGY_KEY_UNAVAILABLE (ticket 07)", () => {
  it("shows the message in 'Não salvo', stops retrying and keeps the text on screen", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    let failSave = true;
    const api = fakeApiOnSave(() =>
      failSave
        ? jsonResponse(
            {
              error: {
                code: "PSYCHOLOGY_KEY_UNAVAILABLE",
                message: KEY_UNAVAILABLE_MESSAGE,
              },
            },
            503,
          )
        : jsonResponse({ data: draftRecord("Acolhimento inicial. Nova anotação.") }, 200),
    );
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderInClinic(<PsychologyEncounterWorkspace {...props} />);

    const evolution = await screen.findByRole("textbox", { name: /Evolução da sessão/ });
    await user.type(evolution, " Nova anotação.");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(11_000);
    });

    await screen.findByText(`Não salvo: ${KEY_UNAVAILABLE_MESSAGE}`);
    expect(api.saves()).toBe(1);

    // Waiting through multiple 30 s retry windows and typing further must not retry automatically.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(90_000);
    });
    expect(api.saves()).toBe(1);

    await user.type(evolution, " Mais texto.");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(api.saves()).toBe(1);
    expect(evolution).toHaveProperty("value", "Acolhimento inicial. Nova anotação. Mais texto.");
    screen.getByText(`Não salvo: ${KEY_UNAVAILABLE_MESSAGE}`);

    // Once the administrator restores the key, a manual save succeeds and clears the error.
    failSave = false;
    await user.click(screen.getByRole("button", { name: "Salvar rascunho" }));
    await screen.findByText("Rascunho salvo com sucesso.");
    expect(api.saves()).toBe(2);
    expect(screen.queryByText(`Não salvo: ${KEY_UNAVAILABLE_MESSAGE}`)).toBeNull();
  });

  it("still retries a generic 503 SERVICE_UNAVAILABLE after 30 s", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const api = fakeApiOnSave(() =>
      jsonResponse(
        {
          error: {
            code: "SERVICE_UNAVAILABLE",
            message: SERVICE_UNAVAILABLE_MESSAGE,
          },
        },
        503,
      ),
    );
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderInClinic(<PsychologyEncounterWorkspace {...props} />);

    const evolution = await screen.findByRole("textbox", { name: /Evolução da sessão/ });
    await user.type(evolution, " Texto.");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(11_000);
    });

    await screen.findByText(`Não salvo: ${SERVICE_UNAVAILABLE_MESSAGE}`);
    expect(api.saves()).toBe(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(31_000);
    });
    expect(api.saves()).toBe(2);
  });
});
