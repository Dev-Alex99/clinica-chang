import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderInClinic } from "@/test/render-in-clinic";
import { EvolutionPanel } from "./evolution-panel";

const PATIENT_ID = "0193a1b2-0000-7000-8000-000000000009";
const DOCTOR = { userId: "0193a1b2-0000-7000-8000-0000000000aa", name: "Dra. Ana Pediatra" };

function point(measuredAt: string, value: number, source: string) {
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
  };
}

function series(
  code: string,
  displayPt: string,
  category: string,
  unit: string,
  points: unknown[],
) {
  return {
    code,
    displayPt,
    category,
    valueType: "QUANTITY",
    unit,
    decimals: 2,
    derived: false,
    referenceRange: null,
    points,
  };
}

/**
 * A boy born on 2026-01-01 at 30 weeks (70 days early). On 2026-03-12 he is 70 days old, corrected
 * age 0, and weighs the WHO median at birth (3.346 kg, SD0 of the published table).
 */
const SERIES = [
  series("WEIGHT", "Peso (kg)", "VITAL", "kg", [
    // 50 days old, 20 days before term-equivalent age: off the WHO curve (review I9).
    point("2026-02-20T15:00:00.000Z", 2.1, "TRIAGE"),
    point("2026-03-12T15:00:00.000Z", 3.346, "TRIAGE"),
    point("2026-07-01T15:00:00.000Z", 6.1, "CONSULTATION"),
  ]),
  series("BIRTH_GESTATIONAL_AGE_WEEKS", "Idade gestacional ao nascer (semanas)", "HISTORY", "wk", [
    point("2026-03-12T15:00:00.000Z", 30, "CONSULTATION"),
  ]),
];

describe("growth curve mode of Evolução (spec 04, ticket 09)", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-11T12:00:00.000Z"));
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async () => Response.json({ data: { series: SERIES } })),
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("draws the WHO percentile bands with the patient's points at corrected age, and their table", async () => {
    const user = userEvent.setup();
    renderInClinic(
      <EvolutionPanel
        patientId={PATIENT_ID}
        growthPatient={{ birthDate: "2026-01-01", sex: "MALE" }}
      />,
    );

    await user.click(await screen.findByRole("button", { name: /Peso \(kg\)/ }));
    await user.click(screen.getByRole("radio", { name: "Curva da OMS" }));

    const chart = await screen.findByRole("img", {
      name: /^Curva de crescimento da OMS: Peso \(kg\)/,
    });
    expect(chart.getAttribute("aria-label")).toContain("faixas de percentil P3 a P97");
    expect(chart.querySelectorAll("[data-percentile-band]")).toHaveLength(2);
    expect(chart.querySelectorAll("[data-patient-point]")).toHaveLength(2);
    expect(
      screen.getByText(
        /1 medida antes do termo corrigido fora da curva da OMS: usar curvas de prematuro \(Fenton\/INTERGROWTH-21st\)/,
      ),
    ).toBeDefined();
    const legend = screen.getByRole("list", { name: "Legenda da curva de crescimento" });
    expect(
      within(legend)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["Paciente", "Mediana (P50)", "P15 a P85", "P3 a P97"]);

    const table = screen.getByRole("table", { name: "Valores de Peso (kg) na curva da OMS" });
    const rows = within(table).getAllByRole("row").slice(1);
    expect(
      rows.map((row) =>
        within(row)
          .getAllByRole("cell")
          .map((cell) => cell.textContent),
      ),
    ).toEqual([
      ["12/03/2026", "0 dias (corrigida)", "3,35", "0,00", "P50"],
      [
        "01/07/2026",
        "3 meses e 19 dias (corrigida)",
        "6,1",
        expect.stringMatching(/^−?\d,\d\d$/),
        expect.stringMatching(/^P\d/),
      ],
    ]);
  });

  it("keeps the timeline for an adult, and for a code without a WHO curve", async () => {
    const user = userEvent.setup();
    const { unmount } = renderInClinic(
      <EvolutionPanel
        patientId={PATIENT_ID}
        growthPatient={{ birthDate: "1980-01-01", sex: "MALE" }}
      />,
    );
    await user.click(await screen.findByRole("button", { name: /Peso \(kg\)/ }));
    expect(screen.queryByRole("radio", { name: "Curva da OMS" })).toBeNull();
    unmount();

    renderInClinic(
      <EvolutionPanel
        patientId={PATIENT_ID}
        growthPatient={{ birthDate: "2026-01-01", sex: "MALE" }}
      />,
    );
    await user.click(await screen.findByRole("button", { name: /Idade gestacional ao nascer/ }));
    expect(screen.queryByRole("radio", { name: "Curva da OMS" })).toBeNull();
  });
});
