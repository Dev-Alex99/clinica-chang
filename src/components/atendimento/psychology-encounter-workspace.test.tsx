import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderInClinic } from "@/test/render-in-clinic";
import { PsychologyEncounterWorkspace } from "./psychology-encounter-workspace";
import type { PsychologyEncounterWorkspaceProps } from "./psychology-encounter-workspace";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));

const ENCOUNTER_ID = "0190a000-0000-7000-8000-000000000001";
const PATIENT_ID = "0190a000-0000-7000-8000-000000000002";
const PSYCHOLOGIST_ID = "0190a000-0000-7000-8000-000000000003";
const PREVIOUS_RECORD_ID = "0190a000-0000-7000-8000-000000000004";
const PREVIOUS_ENCOUNTER_ID = "0190a000-0000-7000-8000-000000000005";
const TEMPLATE_ID = "0190a000-0000-7000-8000-000000000006";

const RECORDS_URL = `/api/v1/patients/${PATIENT_ID}/psychology-records`;
const CARRY_OVER_URL = `/api/v1/psychology-records/carry-over?encounterId=${ENCOUNTER_ID}`;
const TEMPLATES_URL = "/api/v1/templates?category=PSYCHOLOGY_SESSION";

const props: PsychologyEncounterWorkspaceProps = {
  actor: { councilType: "CRP", councilNumber: "03/12345" },
  encounter: {
    id: ENCOUNTER_ID,
    professionalId: PSYCHOLOGIST_ID,
    specialtyId: "0190a000-0000-7000-8000-000000000007",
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

function previousSignedRecord() {
  return {
    id: PREVIOUS_RECORD_ID,
    encounterId: PREVIOUS_ENCOUNTER_ID,
    patientId: PATIENT_ID,
    psychologistId: PSYCHOLOGIST_ID,
    sessionNumber: 7,
    content: {
      schemaVersion: 1,
      sessionNumber: 7,
      demandOrComplaint: "Ansiedade no trabalho.",
      sessionEvolution: "Relato de melhora.",
      nextSessionFocus: "Retomar o conflito com a chefia.",
    },
    multidisciplinarySummary: null,
    status: "SIGNED",
    signedAt: "2026-12-03T15:00:00.000Z",
    contentHash: "a".repeat(64),
    createdAt: "2026-12-03T14:00:00.000Z",
    updatedAt: "2026-12-03T15:00:00.000Z",
    addendums: [],
  };
}

function sessionTemplate() {
  return {
    id: TEMPLATE_ID,
    professionalId: PSYCHOLOGIST_ID,
    category: "PSYCHOLOGY_SESSION",
    scope: "PERSONAL",
    title: "Sessão de acolhimento",
    trigger: null,
    compatible: true,
    content: {
      fields: {
        demandOrComplaint: "Motivo da procura:",
        sessionEvolution: "Acolhimento inicial.",
        therapeuticPlan: "Psicoterapia semanal.",
      },
    },
    isOwn: true,
    canEdit: true,
    createdAt: "2026-12-01T12:00:00.000Z",
    updatedAt: "2026-12-01T12:00:00.000Z",
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function fakePsychologyApi(options: { readonly carryOver: unknown }): void {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      if (url === RECORDS_URL) {
        return jsonResponse({ data: [previousSignedRecord()] });
      }
      if (url === CARRY_OVER_URL) {
        return jsonResponse({ data: options.carryOver });
      }
      if (url === TEMPLATES_URL) {
        return jsonResponse({ data: [sessionTemplate()] });
      }
      if (url.startsWith("/api/v1/documents")) {
        return jsonResponse({ data: [] });
      }
      return jsonResponse({ error: { code: "NOT_FOUND", message: "Não encontrado." } }, 404);
    }),
  );
}

const CARRY_OVER = {
  sourceRecordId: PREVIOUS_RECORD_ID,
  sessionNumber: 7,
  signedAt: "2026-12-03T15:00:00.000Z",
  nextSessionFocus: "Retomar o conflito com a chefia.",
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("PsychologyEncounterWorkspace: previous focus and session templates", () => {
  it("shows the previous session focus and puts it at the start of the session evolution", async () => {
    fakePsychologyApi({ carryOver: CARRY_OVER });
    const user = userEvent.setup();
    renderInClinic(<PsychologyEncounterWorkspace {...props} />);

    const card = await screen.findByRole("region", {
      name: "Foco planejado na sessão anterior (nº 7, 03/12/2026)",
    });
    expect(within(card).getByText("Retomar o conflito com a chefia.")).toBeTruthy();
    expect(screen.getByRole("spinbutton", { name: "Número da sessão" })).toHaveProperty(
      "value",
      "8",
    );

    const evolution = screen.getByRole("textbox", { name: /Evolução da sessão/ });
    await user.type(evolution, "Paciente chegou calma.");
    await user.click(within(card).getByRole("button", { name: "Usar como ponto de partida" }));

    expect(evolution).toHaveProperty(
      "value",
      "Retomar o conflito com a chefia.\n\nPaciente chegou calma.",
    );
  });

  it("shows no card when the patient has no signed session with this psychologist", async () => {
    fakePsychologyApi({ carryOver: null });
    renderInClinic(<PsychologyEncounterWorkspace {...props} />);

    await screen.findByRole("textbox", { name: /Evolução da sessão/ });
    await screen.findByRole("combobox", { name: "Modelo de sessão" });
    expect(screen.queryByRole("region", { name: /Foco planejado na sessão anterior/ })).toBeNull();
  });

  it("applies a session template to empty fields without asking", async () => {
    fakePsychologyApi({ carryOver: null });
    const user = userEvent.setup();
    renderInClinic(<PsychologyEncounterWorkspace {...props} />);

    expect(await screen.findByText(/Mantenha os modelos genéricos/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Gerenciar modelos" }).getAttribute("href")).toBe(
      "/atendimento/modelos",
    );
    const picker = await screen.findByRole("combobox", { name: "Modelo de sessão" });
    await screen.findByRole("option", { name: "Sessão de acolhimento" });
    await user.selectOptions(picker, "Sessão de acolhimento");
    await user.click(screen.getByRole("button", { name: "Aplicar modelo" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByRole("textbox", { name: /Demanda \/ queixa/ })).toHaveProperty(
      "value",
      "Motivo da procura:",
    );
    expect(screen.getByRole("textbox", { name: /Evolução da sessão/ })).toHaveProperty(
      "value",
      "Acolhimento inicial.",
    );
    expect(screen.getByRole("textbox", { name: "Plano terapêutico" })).toHaveProperty(
      "value",
      "Psicoterapia semanal.",
    );
  });

  it("asks before applying a template over a field with text, and then fills only the empty ones", async () => {
    fakePsychologyApi({ carryOver: null });
    const user = userEvent.setup();
    renderInClinic(<PsychologyEncounterWorkspace {...props} />);

    const evolution = await screen.findByRole("textbox", { name: /Evolução da sessão/ });
    await user.type(evolution, "Texto já escrito.");
    const picker = await screen.findByRole("combobox", { name: "Modelo de sessão" });
    await screen.findByRole("option", { name: "Sessão de acolhimento" });
    await user.selectOptions(picker, "Sessão de acolhimento");
    await user.click(screen.getByRole("button", { name: "Aplicar modelo" }));

    const dialog = screen.getByRole("dialog", {
      name: "Aplicar o modelo “Sessão de acolhimento”?",
    });
    expect(within(dialog).getByText(/Evolução da sessão/)).toBeTruthy();
    expect(screen.getByRole("textbox", { name: /Demanda \/ queixa/ })).toHaveProperty("value", "");

    await user.click(within(dialog).getByRole("button", { name: "Aplicar aos campos vazios" }));

    expect(evolution).toHaveProperty("value", "Texto já escrito.");
    expect(screen.getByRole("textbox", { name: /Demanda \/ queixa/ })).toHaveProperty(
      "value",
      "Motivo da procura:",
    );
    expect(screen.getByRole("textbox", { name: "Plano terapêutico" })).toHaveProperty(
      "value",
      "Psicoterapia semanal.",
    );
  });

  it("leaves the form untouched when the confirmation is cancelled", async () => {
    fakePsychologyApi({ carryOver: null });
    const user = userEvent.setup();
    renderInClinic(<PsychologyEncounterWorkspace {...props} />);

    const evolution = await screen.findByRole("textbox", { name: /Evolução da sessão/ });
    await user.type(evolution, "Texto já escrito.");
    await screen.findByRole("option", { name: "Sessão de acolhimento" });
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Modelo de sessão" }),
      "Sessão de acolhimento",
    );
    await user.click(screen.getByRole("button", { name: "Aplicar modelo" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Cancelar" }));

    expect(screen.getByRole("textbox", { name: /Demanda \/ queixa/ })).toHaveProperty("value", "");
    expect(evolution).toHaveProperty("value", "Texto já escrito.");
  });
});
