import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderInClinic } from "@/test/render-in-clinic";
import { EvolutionPanel } from "./evolution-panel";

const PATIENT_ID = "0193a1b2-0000-7000-8000-000000000002";
const OBSERVATIONS_URL = `/api/v1/patients/${PATIENT_ID}/observations`;
const DOCTOR = { userId: "0193a1b2-0000-7000-8000-0000000000aa", name: "Dr. João Chang" };

function point(
  measuredAt: string,
  value: number,
  source: string,
  extra: Record<string, unknown> = {},
) {
  return {
    id: null,
    measuredAt,
    value,
    valueText: null,
    valueCode: null,
    valueDate: null,
    unit: "",
    source,
    interpretation: null,
    referenceLow: null,
    referenceHigh: null,
    referenceText: null,
    qualifier: null,
    recordedBy: DOCTOR,
    ...extra,
  };
}

function series(
  code: string,
  displayPt: string,
  category: string,
  unit: string,
  points: unknown[],
  extra: Record<string, unknown> = {},
) {
  return {
    code,
    displayPt,
    category,
    valueType: "QUANTITY",
    unit,
    decimals: 0,
    derived: false,
    referenceRange: null,
    points,
    ...extra,
  };
}

const SERIES = [
  series("BP_SYSTOLIC", "PA Sistólica (mmHg)", "VITAL", "mm[Hg]", [
    point("2026-06-01T12:00:00.000Z", 140, "TRIAGE"),
    point("2026-12-01T12:00:00.000Z", 150, "CONSULTATION"),
  ]),
  series("BP_DIASTOLIC", "PA Diastólica (mmHg)", "VITAL", "mm[Hg]", [
    point("2026-06-01T12:00:00.000Z", 90, "TRIAGE"),
    point("2026-12-01T12:00:00.000Z", 95, "CONSULTATION"),
  ]),
  series(
    "WEIGHT",
    "Peso (kg)",
    "VITAL",
    "kg",
    [
      point("2025-01-10T12:00:00.000Z", 80, "TRIAGE"),
      point("2026-10-01T12:00:00.000Z", 82.5, "CONSULTATION"),
    ],
    { decimals: 2 },
  ),
  series(
    "FASTING_GLUCOSE",
    "Glicemia de jejum (mg/dL)",
    "LAB",
    "mg/dL",
    [
      point("2026-11-20T12:00:00.000Z", 110, "EXAM_RESULT", {
        interpretation: "HIGH",
        referenceLow: 70,
        referenceHigh: 99,
      }),
    ],
    { referenceRange: { low: 70, high: 99, text: null } },
  ),
];

function stubObservations(body: unknown = { data: { series: SERIES } }) {
  const fetchMock = vi.fn<typeof fetch>(async () => Response.json(body));
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

describe("Evolução panel (spec 04, D3)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-11T12:00:00.000Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("lists each code by category with its latest value, date, interpretation and a mini chart, blood pressure as one entry", async () => {
    const fetchMock = stubObservations();
    renderInClinic(<EvolutionPanel patientId={PATIENT_ID} />);

    const vitals = await screen.findByRole("region", { name: "Sinais vitais" });
    const pressure = within(vitals).getByRole("button", { name: /Pressão arterial \(mmHg\)/ });
    expect(pressure.textContent).toContain("150/95");
    expect(pressure.textContent).toContain("01/12/2026");
    expect(
      within(pressure).getByRole("img", { name: "Tendência de Pressão arterial (mmHg)" }),
    ).toBeDefined();
    expect(within(vitals).queryByRole("button", { name: /PA Sistólica/ })).toBeNull();

    const labs = screen.getByRole("region", { name: "Exames laboratoriais" });
    const glucose = within(labs).getByRole("button", { name: /Glicemia de jejum/ });
    expect(glucose.textContent).toContain("110");
    expect(glucose.textContent).toContain("Alto");
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(OBSERVATIONS_URL);
  });

  it("opens a code as a line chart with its reference band, points by origin and the table of values", async () => {
    stubObservations();
    const user = userEvent.setup();
    renderInClinic(<EvolutionPanel patientId={PATIENT_ID} />);

    await user.click(await screen.findByRole("button", { name: /Glicemia de jejum/ }));

    const chart = screen.getByRole("img", { name: /^Gráfico de Glicemia de jejum \(mg\/dL\)/ });
    expect(chart.getAttribute("aria-label")).toContain("faixa de referência de 70 a 99 mg/dL");
    const legend = screen.getByRole("list", { name: "Legenda do gráfico" });
    expect(
      within(legend)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["Exame", "Faixa de referência: 70–99 mg/dL"]);

    const table = screen.getByRole("table", { name: "Valores de Glicemia de jejum (mg/dL)" });
    const rows = within(table).getAllByRole("row");
    expect(rows).toHaveLength(2);
    expect(within(rows[1] as HTMLElement).getByRole("cell", { name: "Alto" })).toBeDefined();
    expect(within(rows[1] as HTMLElement).getByRole("cell", { name: "Exame" })).toBeDefined();
    expect(within(rows[1] as HTMLElement).getByRole("cell", { name: DOCTOR.name })).toBeDefined();

    await user.click(screen.getByRole("button", { name: "Voltar à lista" }));
    expect(screen.getByRole("region", { name: "Sinais vitais" })).toBeDefined();
  });

  it("charts systolic and diastolic pressure together, with one table row per measurement", async () => {
    stubObservations();
    const user = userEvent.setup();
    renderInClinic(<EvolutionPanel patientId={PATIENT_ID} />);

    await user.click(await screen.findByRole("button", { name: /Pressão arterial/ }));

    const chart = screen.getByRole("img", { name: /^Gráfico de Pressão arterial \(mmHg\)/ });
    expect(chart.getAttribute("aria-label")).toContain("último 150/95");
    const legend = screen.getByRole("list", { name: "Legenda do gráfico" });
    expect(
      within(legend)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["Sistólica", "Diastólica", "Triagem", "Consulta"]);

    const table = screen.getByRole("table", { name: "Valores de Pressão arterial (mmHg)" });
    expect(within(table).getByRole("columnheader", { name: "Diastólica" })).toBeDefined();
    const cells = within(table)
      .getAllByRole("row")
      .slice(1)
      .map((row) =>
        within(row)
          .getAllByRole("cell")
          .slice(0, 3)
          .map((cell) => cell.textContent),
      );
    expect(cells).toEqual([
      ["01/12/2026", "150", "95"],
      ["01/06/2026", "140", "90"],
    ]);
  });

  it("filters the chart and the table by period", async () => {
    stubObservations();
    const user = userEvent.setup();
    renderInClinic(<EvolutionPanel patientId={PATIENT_ID} />);

    await user.click(await screen.findByRole("button", { name: /Peso \(kg\)/ }));
    const table = (): HTMLElement => screen.getByRole("table", { name: "Valores de Peso (kg)" });
    const period = screen.getByRole("group", { name: "Período" });

    expect(within(period).getByRole("radio", { name: "Tudo" })).toHaveProperty("checked", true);
    expect(within(table()).getAllByRole("row")).toHaveLength(3);

    await user.click(within(period).getByRole("radio", { name: "1 ano" }));
    expect(within(table()).getAllByRole("row")).toHaveLength(2);
    expect(within(table()).getByRole("cell", { name: "82,5" })).toBeDefined();

    await user.click(within(period).getByRole("radio", { name: "6 meses" }));
    expect(within(table()).getAllByRole("row")).toHaveLength(2);
  });

  it("says so when the patient has no numeric observation, and when the read fails", async () => {
    stubObservations({ data: { series: [] } });
    const { unmount } = renderInClinic(<EvolutionPanel patientId={PATIENT_ID} />);
    expect(await screen.findByText("Nenhuma observação registrada.")).toBeDefined();
    unmount();

    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () => Response.json({ error: { code: "X" } }, { status: 500 })),
    );
    renderInClinic(<EvolutionPanel patientId={PATIENT_ID} />);
    expect((await screen.findByRole("alert")).textContent).toBe(
      "Não foi possível carregar a evolução.",
    );
  });
});
