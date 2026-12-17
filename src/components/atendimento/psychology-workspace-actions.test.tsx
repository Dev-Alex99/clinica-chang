import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderInClinic } from "@/test/render-in-clinic";
import { PsychologyEncounterWorkspace } from "./psychology-encounter-workspace";
import type { PsychologyEncounterWorkspaceProps } from "./psychology-encounter-workspace";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));

const ENCOUNTER_ID = "0190a000-0000-7000-8000-000000000011";
const PATIENT_ID = "0190a000-0000-7000-8000-000000000012";
const PSYCHOLOGIST_ID = "0190a000-0000-7000-8000-000000000013";
const RECORD_ID = "0190a000-0000-7000-8000-000000000014";

const RECORDS_URL = `/api/v1/patients/${PATIENT_ID}/psychology-records`;
const SIGN_URL = `/api/v1/psychology-records/${RECORD_ID}/sign`;
const TRANSITION_URL = `/api/v1/encounters/${ENCOUNTER_ID}/transition`;

/**
 * Every endpoint the psychology workspace may call. Anything else (allergies, vital signs,
 * clinical records, the patient summary...) is medical data the screen must never read.
 */
const PSYCHOLOGY_ENDPOINTS: readonly RegExp[] = [
  new RegExp(`^/api/v1/patients/${PATIENT_ID}/psychology-records$`),
  /^\/api\/v1\/psychology-records\//,
  /^\/api\/v1\/templates\?category=PSYCHOLOGY_SESSION$/,
  new RegExp(`^/api/v1/documents\\?encounterId=${ENCOUNTER_ID}$`),
  new RegExp(`^/api/v1/encounters/${ENCOUNTER_ID}/transition$`),
];

function props(status: "CALLED" | "IN_PROGRESS"): PsychologyEncounterWorkspaceProps {
  return {
    actor: { councilType: "CRP", councilNumber: "03/12345" },
    encounter: {
      id: ENCOUNTER_ID,
      professionalId: PSYCHOLOGIST_ID,
      specialtyId: "0190a000-0000-7000-8000-000000000017",
      status,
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
}

function record(status: "DRAFT" | "SIGNED") {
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
      sessionEvolution: "Acolhimento.",
    },
    multidisciplinarySummary: null,
    status,
    signedAt: status === "SIGNED" ? "2026-12-10T13:00:00.000Z" : null,
    contentHash: status === "SIGNED" ? "a".repeat(64) : null,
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

interface FakeApi {
  readonly calls: { readonly method: string; readonly url: string; readonly body: unknown }[];
  readonly foreign: string[];
}

/** A saved draft of this encounter; records every call and every non-psychology URL. */
function fakeApi(): FakeApi {
  const api: FakeApi = { calls: [], foreign: [] };
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : null;
      api.calls.push({ method, url, body });
      if (!PSYCHOLOGY_ENDPOINTS.some((pattern) => pattern.test(url))) {
        api.foreign.push(url);
        return jsonResponse({ error: { code: "FORBIDDEN", message: "Proibido." } }, 403);
      }
      if (url === RECORDS_URL && method === "GET") {
        return jsonResponse({ data: [record("DRAFT")] });
      }
      if (url === `/api/v1/psychology-records/${RECORD_ID}` && method === "PATCH") {
        return jsonResponse({ data: record("DRAFT") });
      }
      if (url === SIGN_URL) {
        return jsonResponse({ data: record("SIGNED") });
      }
      if (url === TRANSITION_URL) {
        return jsonResponse({ data: { id: ENCOUNTER_ID, status: "FINISHED", version: 3 } });
      }
      return jsonResponse({ data: [] });
    }),
  );
  return api;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("PsychologyEncounterWorkspace: one main action", () => {
  it("offers only 'Assinar e finalizar…' to sign an encounter in progress", async () => {
    fakeApi();
    renderInClinic(<PsychologyEncounterWorkspace {...props("IN_PROGRESS")} />);

    expect(await screen.findByRole("button", { name: "Assinar e finalizar…" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: /^Assinar registro/i })).toBeNull();
    expect(screen.getByRole("button", { name: "Salvar rascunho" })).toBeTruthy();
  });

  it("signs and finishes the encounter from the confirmation dialog", async () => {
    const api = fakeApi();
    const user = userEvent.setup();
    renderInClinic(<PsychologyEncounterWorkspace {...props("IN_PROGRESS")} />);

    await user.click(await screen.findByRole("button", { name: "Assinar e finalizar…" }));
    const dialog = screen.getByRole("dialog", { name: "Assinar o registro da sessão?" });
    await user.click(within(dialog).getByRole("button", { name: "Assinar e finalizar" }));

    await waitFor(() => {
      expect(api.calls.some((call) => call.url === TRANSITION_URL)).toBe(true);
    });
    expect(api.calls.some((call) => call.url === SIGN_URL)).toBe(true);
    expect(await screen.findByText("Atendimento finalizado com sucesso.")).toBeTruthy();
  });

  it("signs without finishing when the psychologist chooses 'Só assinar'", async () => {
    const api = fakeApi();
    const user = userEvent.setup();
    renderInClinic(<PsychologyEncounterWorkspace {...props("IN_PROGRESS")} />);

    await user.click(await screen.findByRole("button", { name: "Assinar e finalizar…" }));
    const dialog = screen.getByRole("dialog", { name: "Assinar o registro da sessão?" });
    await user.click(within(dialog).getByRole("button", { name: "Só assinar" }));

    expect(await screen.findByText(/Registro psicológico assinado com sucesso/)).toBeTruthy();
    // The signature pins the version the last save returned (ticket fiabilidad/02).
    expect(api.calls.filter((call) => call.url === SIGN_URL)).toEqual([
      { method: "POST", url: SIGN_URL, body: { expectedUpdatedAt: "2026-12-10T12:30:00.000Z" } },
    ]);
    expect(api.calls.some((call) => call.url === TRANSITION_URL)).toBe(false);
    expect(screen.getByRole("button", { name: "Finalizar atendimento" })).toBeTruthy();
  });

  it("opens the sign confirmation on a safe control: Enter does not sign, and Esc gives the focus back to the trigger (as the medical close dialog, QA F05)", async () => {
    const api = fakeApi();
    const user = userEvent.setup();
    renderInClinic(<PsychologyEncounterWorkspace {...props("IN_PROGRESS")} />);
    const trigger = await screen.findByRole("button", { name: "Assinar e finalizar…" });
    const dialogName = "Assinar o registro da sessão?";

    await user.click(trigger);
    const dialog = await screen.findByRole("dialog", { name: dialogName });
    expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "Cancelar" }));
    await user.keyboard("{Enter}");

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: dialogName })).toBeNull();
    });
    expect(document.activeElement).toBe(trigger);

    await user.click(trigger);
    // jsdom has no Escape-to-cancel: the cancel event is what the browser fires on Escape.
    fireEvent(
      await screen.findByRole("dialog", { name: dialogName }),
      new Event("cancel", { cancelable: true }),
    );

    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: dialogName })).toBeNull();
    });
    expect(document.activeElement).toBe(trigger);
    expect(api.calls.some((call) => call.url === SIGN_URL)).toBe(false);
    expect(api.calls.some((call) => call.url === TRANSITION_URL)).toBe(false);
  });

  it("leads with 'Iniciar atendimento' while the patient has only been called", async () => {
    fakeApi();
    renderInClinic(<PsychologyEncounterWorkspace {...props("CALLED")} />);

    expect(await screen.findByRole("button", { name: "Iniciar atendimento" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Assinar e finalizar…" })).toBeNull();
  });
});

describe("PsychologyEncounterWorkspace: isolation from medical data", () => {
  it("calls no endpoint outside the psychology record, its templates, documents and transition", async () => {
    const api = fakeApi();
    const user = userEvent.setup();
    renderInClinic(<PsychologyEncounterWorkspace {...props("IN_PROGRESS")} />);

    await screen.findByRole("combobox", { name: "Modelo de sessão" });
    await user.click(screen.getByRole("button", { name: "Assinar e finalizar…" }));
    await user.click(
      within(screen.getByRole("dialog", { name: "Assinar o registro da sessão?" })).getByRole(
        "button",
        { name: "Assinar e finalizar" },
      ),
    );
    await screen.findByText("Atendimento finalizado com sucesso.");

    expect(api.foreign).toEqual([]);
  });
});
