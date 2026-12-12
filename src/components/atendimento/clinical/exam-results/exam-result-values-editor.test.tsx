import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderInClinic } from "@/test/render-in-clinic";
import type { ExamResultAnalyteDto, ExamResultEntryDto } from "./exam-result-entry-dto";
import { ExamResultValuesEditor } from "./exam-result-values-editor";

const ORDER_ID = "0193c0de-0000-7000-8000-000000000001";
const URL = `/api/v1/exam-orders/${ORDER_ID}/result-values`;

function analyte(
  code: string,
  displayPt: string,
  unit: string,
  low: number,
  high: number,
): ExamResultAnalyteDto {
  return {
    code,
    displayPt,
    valueType: "QUANTITY",
    unit,
    decimals: 1,
    answers: null,
    defaultRange: { low, high, text: null },
    current: null,
  };
}

const ENTRY: ExamResultEntryDto = {
  examOrder: {
    id: ORDER_ID,
    examName: "Hemograma Completo",
    status: "PENDING",
    externalRequest: false,
    resultDate: null,
  },
  panel: { code: "CBC", displayPt: "Hemograma completo" },
  panelCodes: ["HEMOGLOBIN", "LEUKOCYTES", "PLATELETS"],
  analytes: [
    analyte("HEMOGLOBIN", "Hemoglobina", "g/dL", 12, 15.5),
    analyte("LEUKOCYTES", "Leucócitos", "10*3/uL", 4, 11),
    analyte("PLATELETS", "Plaquetas", "10*3/uL", 150, 450),
    { ...analyte("GLUCOSE_FASTING", "Glicemia de jejum", "mg/dL", 70, 99), decimals: 0 },
    {
      code: "URINE_NITRITE",
      displayPt: "Nitrito na urina",
      valueType: "CODED",
      unit: null,
      decimals: null,
      answers: [
        { code: "NEGATIVE", labelPt: "Negativo", normal: true },
        { code: "POSITIVE", labelPt: "Positivo", normal: false },
      ],
      defaultRange: { low: null, high: null, text: "Negativo" },
      current: null,
    },
  ],
  hasAbnormalValues: false,
  hasCriticalValues: false,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function fakeApi() {
  const posted: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      if (String(input) !== URL) {
        return jsonResponse({ error: { message: "Not found" } }, 404);
      }
      if (init?.method === "POST" && typeof init.body === "string") {
        posted.push(JSON.parse(init.body));
        return jsonResponse({ data: { ...ENTRY, hasAbnormalValues: true } });
      }
      return jsonResponse({ data: ENTRY });
    }),
  );
  return posted;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("ExamResultValuesEditor", () => {
  it("fills the panel with Tab, marks ↑/↓ against the range, and posts the values", async () => {
    const posted = fakeApi();
    const onSaved = vi.fn();
    const user = userEvent.setup();
    renderInClinic(
      <ExamResultValuesEditor
        examOrderId={ORDER_ID}
        onSaved={onSaved}
        onCancel={() => undefined}
      />,
    );

    const hemoglobin = await screen.findByRole("textbox", { name: "Hemoglobina" });
    expect(screen.queryByRole("textbox", { name: "Nitrito na urina" })).toBeNull();
    await user.click(hemoglobin);
    await user.keyboard("10,2");
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Leucócitos" }));
    await user.keyboard("6,8");
    await user.tab();
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Plaquetas" }));
    await user.keyboard("520");

    const rowOf = (name: string) => within(screen.getByRole("row", { name: new RegExp(name) }));
    expect(rowOf("Hemoglobina").getByText("↓")).not.toBeNull();
    expect(rowOf("Hemoglobina").getByText("Abaixo da referência")).not.toBeNull();
    expect(rowOf("Leucócitos").queryByText(/↑|↓/)).toBeNull();
    expect(rowOf("Plaquetas").getByText("↑")).not.toBeNull();

    await user.click(screen.getByRole("button", { name: "Salvar valores" }));
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalled();
    });
    expect(posted).toEqual([
      {
        collectedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        values: [
          {
            code: "HEMOGLOBIN",
            value: 10.2,
            unit: "g/dL",
            referenceLow: 12,
            referenceHigh: 15.5,
            referenceText: null,
          },
          {
            code: "LEUKOCYTES",
            value: 6.8,
            unit: "10*3/uL",
            referenceLow: 4,
            referenceHigh: 11,
            referenceText: null,
          },
          {
            code: "PLATELETS",
            value: 520,
            unit: "10*3/uL",
            referenceLow: 150,
            referenceHigh: 450,
            referenceText: null,
          },
        ],
      },
    ]);
  });

  it("adds a loose analyte of the catalog and refuses a value that is not a number", async () => {
    const posted = fakeApi();
    const user = userEvent.setup();
    renderInClinic(
      <ExamResultValuesEditor
        examOrderId={ORDER_ID}
        onSaved={() => undefined}
        onCancel={() => undefined}
      />,
    );

    await screen.findByRole("textbox", { name: "Hemoglobina" });
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Adicionar analito" }),
      "URINE_NITRITE",
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Nitrito na urina" }),
      "POSITIVE",
    );
    expect(
      within(screen.getByRole("row", { name: /Nitrito na urina/ })).getByText("Alterado"),
    ).not.toBeNull();

    await user.type(screen.getByRole("textbox", { name: "Hemoglobina" }), "abc");
    await user.click(screen.getByRole("button", { name: "Salvar valores" }));
    expect((await screen.findByRole("alert")).textContent).toContain(
      "Hemoglobina: informe um número",
    );
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Hemoglobina" }));
    expect(posted).toEqual([]);
  });

  it('shows the unit beside the value, and marks a panic value "Crítico" apart from ↑/↓ (ticket 21, L2/L3)', async () => {
    fakeApi();
    const user = userEvent.setup();
    renderInClinic(
      <ExamResultValuesEditor
        examOrderId={ORDER_ID}
        onSaved={() => undefined}
        onCancel={() => undefined}
      />,
    );

    const hemoglobin = await screen.findByRole("textbox", { name: "Hemoglobina" });
    expect(hemoglobin.closest("td")?.textContent).toContain("g/dL");
    expect(screen.getByRole("textbox", { name: "Plaquetas" }).closest("td")?.textContent).toContain(
      "mil/µL",
    );

    await user.type(hemoglobin, "6,5");
    await user.type(screen.getByRole("textbox", { name: "Plaquetas" }), "120");
    const rowOf = (name: string) => within(screen.getByRole("row", { name: new RegExp(name) }));
    expect(rowOf("Hemoglobina").getByText("Crítico")).not.toBeNull();
    expect(rowOf("Plaquetas").queryByText("Crítico")).toBeNull();
    expect(rowOf("Plaquetas").getByText("↓")).not.toBeNull();
  });

  it("marks a panic value with the solid red badge, its octagon and the word, never colour alone (spec 05, D4)", async () => {
    fakeApi();
    const user = userEvent.setup();
    renderInClinic(
      <ExamResultValuesEditor
        examOrderId={ORDER_ID}
        onSaved={() => undefined}
        onCancel={() => undefined}
      />,
    );

    await user.type(await screen.findByRole("textbox", { name: "Hemoglobina" }), "6,5");

    const row = screen.getByRole("row", { name: /Hemoglobina/ });
    const badge = within(row).getByText("Crítico");
    expect(badge.getAttribute("data-status")).toBe("critical");
    expect(badge.className).toContain("bg-danger-solid");
    expect(badge.querySelector('[data-icon="octagon"]')).not.toBeNull();
    // The table stays a table in a named, scrollable region when the sidebar is narrow (D6).
    expect(screen.getByRole("region", { name: /Valores do resultado/ }).contains(row)).toBe(true);
  });

  it("asks to confirm a value unusual for the analyte's unit before saving it (ticket 21, L2)", async () => {
    const posted = fakeApi();
    const onSaved = vi.fn();
    const user = userEvent.setup();
    renderInClinic(
      <ExamResultValuesEditor
        examOrderId={ORDER_ID}
        onSaved={onSaved}
        onCancel={() => undefined}
      />,
    );

    await screen.findByRole("textbox", { name: "Hemoglobina" });
    await user.selectOptions(
      screen.getByRole("combobox", { name: "Adicionar analito" }),
      "GLUCOSE_FASTING",
    );
    await user.type(screen.getByRole("textbox", { name: "Glicemia de jejum" }), "15");
    expect(
      within(screen.getByRole("row", { name: /Glicemia de jejum/ })).getByText(/mmol\/L/),
    ).not.toBeNull();

    await user.click(screen.getByRole("button", { name: "Salvar valores" }));
    expect((await screen.findByRole("alert")).textContent).toContain("Confira a unidade");
    expect(posted).toEqual([]);

    await user.click(screen.getByRole("button", { name: "Confirmar e salvar" }));
    await waitFor(() => {
      expect(onSaved).toHaveBeenCalled();
    });
    expect(posted).toEqual([
      {
        collectedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
        values: [
          {
            code: "GLUCOSE_FASTING",
            value: 15,
            unit: "mg/dL",
            referenceLow: 70,
            referenceHigh: 99,
            referenceText: null,
          },
        ],
      },
    ]);
  });
});
