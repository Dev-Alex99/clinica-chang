import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  encounter,
  ENCOUNTER_ID,
  jsonResponse,
  PATIENT_ID,
  patientSummary,
} from "@/test/fixtures/clinical-workspace";
import { EncounterHeader } from "./encounter-header";

const SUMMARY_URL = `/api/v1/patients/${PATIENT_ID}/summary?encounterId=${ENCOUNTER_ID}`;
const ALLERGIES_URL = `/api/v1/patients/${PATIENT_ID}/allergies`;
const CONDITIONS_URL = `/api/v1/patients/${PATIENT_ID}/conditions`;

const summaryWithHistory = patientSummary({
  visit: {
    appointmentType: "FOLLOW_UP",
    receptionNote: "Trouxe os exames de sangue.",
    triage: {
      chiefComplaint: "Cefaleia há 3 dias",
      recordedAt: "2026-12-10T12:12:00.000Z",
      recordedByName: "Maria Souza",
      flags: ["BP_HIGH"],
    },
  },
  medical: {
    lastVisit: {
      date: "2026-11-20T14:30:00.000Z",
      specialtyName: "Clínica Geral",
      professionalName: "Dr. João Chang",
      primaryCid10: { code: "I10", description: "Hipertensão essencial (primária)" },
    },
    lastVitals: [
      {
        code: "BP_SYSTOLIC",
        value: 128,
        unit: "mm[Hg]",
        measuredAt: "2026-11-20T14:30:00.000Z",
        source: "CONSULTATION",
      },
      {
        code: "WEIGHT",
        value: 81.5,
        unit: "kg",
        measuredAt: "2026-11-20T14:30:00.000Z",
        source: "CONSULTATION",
      },
      {
        code: "HEIGHT",
        value: 176,
        unit: "cm",
        measuredAt: "2026-11-20T14:30:00.000Z",
        source: "CONSULTATION",
      },
    ],
    activeProblems: [
      {
        id: "0193a1b2-0000-7000-8000-000000000031",
        codeSystem: "CID10",
        code: "I10",
        description: "Hipertensão arterial",
        onsetDate: null,
        notes: "Controlada com losartana.",
      },
    ],
    currentMedications: [
      {
        id: "0193a1b2-0000-7000-8000-000000000032",
        name: "Losartana 50 mg",
        dosage: "1 comprimido",
        frequency: "1x ao dia",
        stopsOn: null,
      },
    ],
    pendingResults: {
      awaitingResult: 2,
      awaitingReview: 1,
      recent: [
        {
          examOrderId: "0193a1b2-0000-7000-8000-0000000000e1",
          examName: "Hemograma completo",
          status: "RESULT_RECEIVED",
          resultDate: "2026-12-08",
          abnormalValues: true,
          criticalValues: false,
        },
        {
          examOrderId: "0193a1b2-0000-7000-8000-0000000000e2",
          examName: "Potássio",
          status: "RESULT_RECEIVED",
          resultDate: "2026-12-09",
          abnormalValues: true,
          criticalValues: true,
        },
      ],
    },
  },
});

function stubApi(summaries: readonly unknown[]): ReturnType<typeof vi.fn<typeof fetch>> {
  let summaryCalls = 0;
  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    const url = String(input);
    if (url === SUMMARY_URL) {
      const body = summaries[Math.min(summaryCalls, summaries.length - 1)];
      summaryCalls += 1;
      return jsonResponse({ data: body });
    }
    if (url === ALLERGIES_URL) {
      return jsonResponse({ data: [], patientReported: [] });
    }
    if (url === CONDITIONS_URL && init?.method === "POST") {
      return jsonResponse({ data: { id: "0193a1b2-0000-7000-8000-000000000033" } }, 201);
    }
    return jsonResponse({ error: { message: "unexpected" } }, 500);
  });
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

/** The patient's sticky bar: the `<header>` that holds the patient's name (h1). */
function patientBar(): HTMLElement {
  const bar = screen.getByRole("heading", { level: 1 }).closest("header");
  if (bar === null) throw new Error("The patient's name is not inside a header.");
  return bar;
}

function requestedUrls(fetchMock: ReturnType<typeof vi.fn<typeof fetch>>): string[] {
  return fetchMock.mock.calls.map(([input]) => String(input));
}

function renderHeader() {
  render(
    <EncounterHeader encounter={encounter} encounterStatus="IN_PROGRESS" isSigned={false}>
      <button type="button">Salvar</button>
    </EncounterHeader>,
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("EncounterHeader with the patient summary", () => {
  it("mounts with one summary request plus the allergies, and shows the visit, history, vitals, problems, medications and pending results", async () => {
    const fetchMock = stubApi([summaryWithHistory]);
    renderHeader();

    const summary = await screen.findByRole("region", { name: "Resumo do paciente" });
    await within(summary).findByText("Hipertensão arterial");

    expect(requestedUrls(fetchMock).toSorted()).toEqual([ALLERGIES_URL, SUMMARY_URL]);
    const header = patientBar();
    within(header).getByText("Retorno");
    within(header).getByText("Trouxe os exames de sangue.");
    within(header).getByText("Motivo (triagem): Cefaleia há 3 dias");
    within(header).getByText("PA elevada");
    within(summary).getByText(/20\/11\/2026 · Clínica Geral · Dr\. João Chang · I10/);
    within(summary).getByText("Losartana 50 mg · 1 comprimido · 1x ao dia");
    within(summary).getByText("2 aguardando resultado · 1 para revisar");
    const hemogram = within(summary)
      .getByText(/Hemograma completo/)
      .closest("li");
    const potassium = within(summary)
      .getByText(/Potássio/)
      .closest("li");
    expect(
      hemogram === null ? null : within(hemogram).queryByText("Valores alterados"),
    ).not.toBeNull();
    expect(hemogram === null ? null : within(hemogram).queryByText("Crítico")).toBeNull();
    expect(potassium === null ? null : within(potassium).queryByText("Crítico")).not.toBeNull();
    // The summary scrolls away; the critical result stays in the sticky bar (spec 05, D4).
    const critical = within(header).getByRole("region", { name: "Resultados com valor crítico" });
    within(critical).getByText("Crítico");
    within(critical).getByText("Potássio");
    expect(within(critical).queryByText(/Hemograma/)).toBeNull();

    const vitals = within(summary).getByRole("region", { name: "Últimos sinais vitais" });
    expect(within(vitals).getByText("PA Sistólica (mmHg)")).toBeDefined();
    expect(within(vitals).getByText("128")).toBeDefined();
    expect(within(vitals).getByText("81,5")).toBeDefined();
    expect(within(vitals).getByText("IMC 26,3 kg/m²")).toBeDefined();
  });

  it("shows a problem's notes on its chip, as the strip did before the summary (review N3)", async () => {
    stubApi([summaryWithHistory]);
    renderHeader();

    const problems = await screen.findByRole("region", { name: "Condições Crônicas do Paciente" });
    const chip = await within(problems).findByText("Hipertensão arterial");

    expect(chip.closest("[title]")?.getAttribute("title")).toBe("Controlada com losartana.");
    expect(within(problems).getByText("Observações: Controlada com losartana.")).toBeDefined();
  });

  it("adds a problem from the header and shows it once the summary is reloaded", async () => {
    const withNewProblem = patientSummary({
      medical: {
        ...summaryWithHistory.medical,
        activeProblems: [
          {
            id: "0193a1b2-0000-7000-8000-000000000033",
            codeSystem: "CID10",
            code: "E11",
            description: "Diabetes tipo 2",
            onsetDate: null,
            notes: null,
          },
        ],
      },
    });
    const fetchMock = stubApi([summaryWithHistory, withNewProblem]);
    const user = userEvent.setup();
    renderHeader();
    const summary = await screen.findByRole("region", { name: "Resumo do paciente" });
    await within(summary).findByText("Hipertensão arterial");

    await user.click(within(summary).getByRole("button", { name: "+ Condição" }));
    await user.type(
      within(summary).getByRole("combobox", { name: "Condição crônica" }),
      "Diabetes tipo 2",
    );
    await user.click(within(summary).getByRole("button", { name: "Salvar" }));

    await within(summary).findByText("Diabetes tipo 2");
    const post = fetchMock.mock.calls.find(
      ([input, init]) => String(input) === CONDITIONS_URL && init?.method === "POST",
    );
    expect(JSON.parse(String(post?.[1]?.body))).toMatchObject({
      description: "Diabetes tipo 2",
      clinicalStatus: "ACTIVE",
    });
    expect(requestedUrls(fetchMock).filter((url) => url === SUMMARY_URL)).toHaveLength(2);
  });

  it('folds the summary behind "Ver resumo", which Alt+S also toggles', async () => {
    stubApi([summaryWithHistory]);
    renderHeader();
    const toggle = await screen.findByRole("button", { name: "Ver resumo" });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");

    fireEvent.keyDown(window, { key: "s", altKey: true });
    await waitFor(() => {
      expect(toggle.getAttribute("aria-expanded")).toBe("true");
    });
  });
});
