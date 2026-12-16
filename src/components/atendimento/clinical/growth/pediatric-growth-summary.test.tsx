import { screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { renderInClinic } from "@/test/render-in-clinic";
import { PediatricGrowthSummary } from "./pediatric-growth-summary";

const PRETERM = { gestationalAgeWeeks: 30, gestationalAgeDays: 0 };

describe("Pediatria growth summary (spec 04, ticket 09)", () => {
  it("shows the corrected age and the head circumference before the second birthday", async () => {
    renderInClinic(
      <PediatricGrowthSummary
        patient={{ ageDays: 70, sex: "MALE" }}
        measurements={{ weightKg: 3.346, lengthHeightCm: 49.884, headCircumferenceCm: 34.462 }}
        values={PRETERM}
      />,
    );

    const table = await screen.findByRole("table", {
      name: "Escore Z e percentil das medidas desta consulta",
    });
    expect(
      screen.getByText(/Idade corrigida: 0 dias \(prematuridade de 10 semanas\)/),
    ).toBeDefined();
    const weight = within(table).getByRole("row", { name: /Peso para a idade/ });
    expect(
      within(weight)
        .getAllByRole("cell")
        .map((cell) => cell.textContent),
    ).toEqual(["3,3 kg", "0,00", "P50"]);
    expect(
      within(table).getByRole("row", { name: /Perímetro cefálico para a idade/ }),
    ).toBeDefined();
  });

  // Audit 2026-12-16 (PD2): a weight-for-age z below -3 is severe underweight (WHO 2019,
  // https://www.who.int/publications/i/item/9789241515559), so a value beyond the table edge says
  // its side instead of a bare "Fora da tabela".
  it("says a weight far below the table is below it, not just out of it", async () => {
    renderInClinic(
      <PediatricGrowthSummary
        patient={{ ageDays: 30, sex: "MALE" }}
        measurements={{ weightKg: 1.5, lengthHeightCm: null, headCircumferenceCm: null }}
        values={{ gestationalAgeWeeks: 39, gestationalAgeDays: 0 }}
      />,
    );

    const table = await screen.findByRole("table", {
      name: "Escore Z e percentil das medidas desta consulta",
    });
    const weight = within(table).getByRole("row", { name: /Peso para a idade/ });
    expect(
      within(weight)
        .getAllByRole("cell")
        .map((cell) => cell.textContent),
    ).toEqual(["1,5 kg", "< −4 (abaixo da tabela)", "< P0,1"]);
  });

  it("shows neither the corrected age nor the head circumference after the second birthday", async () => {
    renderInClinic(
      <PediatricGrowthSummary
        patient={{ ageDays: 3 * 365, sex: "FEMALE" }}
        measurements={{ weightKg: 14, lengthHeightCm: 95, headCircumferenceCm: 49 }}
        values={{ ...PRETERM, lengthPosition: "STANDING" }}
      />,
    );

    const table = await screen.findByRole("table", {
      name: "Escore Z e percentil das medidas desta consulta",
    });
    expect(screen.queryByText(/Idade corrigida/)).toBeNull();
    expect(within(table).queryByRole("row", { name: /Perímetro cefálico/ })).toBeNull();
    expect(
      within(table)
        .getAllByRole("row")
        .slice(1)
        .map((row) => within(row).getByRole("rowheader").textContent),
    ).toEqual(["Peso para a idade", "Comprimento/estatura para a idade", "IMC para a idade"]);
  });

  it("reads no WHO z-score before term-equivalent age and points to the preterm curves (review I9)", async () => {
    renderInClinic(
      <PediatricGrowthSummary
        patient={{ ageDays: 50, sex: "MALE" }}
        measurements={{ weightKg: 2.9, lengthHeightCm: null, headCircumferenceCm: null }}
        values={{ gestationalAgeWeeks: 32, gestationalAgeDays: 0 }}
      />,
    );

    expect(
      await screen.findByText(
        /Antes do termo corrigido: usar curvas de prematuro \(Fenton\/INTERGROWTH-21st\)/,
      ),
    ).toBeDefined();
    expect(screen.getByText(/faltam 6 dias para o termo corrigido/)).toBeDefined();
    expect(screen.queryByRole("table")).toBeNull();
  });

  it("asks for the measurements in Sinais vitais before loading the curves", () => {
    renderInClinic(
      <PediatricGrowthSummary
        patient={{ ageDays: 100, sex: "MALE" }}
        measurements={{ weightKg: null, lengthHeightCm: null, headCircumferenceCm: null }}
        values={{}}
      />,
    );
    expect(
      screen.getByText(
        /Registre peso, comprimento\/estatura ou perímetro cefálico em Sinais vitais/,
      ),
    ).toBeDefined();
    expect(screen.queryByRole("table")).toBeNull();
  });
});
