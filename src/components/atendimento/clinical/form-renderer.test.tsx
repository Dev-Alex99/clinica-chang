import { cleanup, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import type {
  FormDefinition,
  FormField,
  FormPatientContext,
  FormValues,
} from "@/lib/clinical/forms/form-definition";
import { renderInClinic } from "@/test/render-in-clinic";
import { FormRenderer } from "./form-renderer";

const ADULT_MAN: FormPatientContext = { ageDays: 40 * 365, sex: "MALE" };
const ADULT_WOMAN: FormPatientContext = { ageDays: 40 * 365, sex: "FEMALE" };
const BABY: FormPatientContext = { ageDays: 200, sex: "FEMALE" };

/** A definition that exists only in this test. */
function formOf(
  fields: readonly FormField[],
  sectionVisibility?: FormDefinition["sections"][number]["visibility"],
): FormDefinition {
  return {
    key: "CLINICA_GERAL",
    version: 99,
    sections: [
      {
        id: "main",
        titlePt: "Principal",
        fields,
        ...(sectionVisibility === undefined ? {} : { visibility: sectionVisibility }),
      },
    ],
  };
}

/** Renders the form as the workspace does: every change replaces the values. */
function renderForm(
  definition: FormDefinition,
  options: { readonly initial?: FormValues; readonly patient?: FormPatientContext } = {},
): { readonly changes: FormValues[] } {
  const changes: FormValues[] = [];
  function Harness() {
    const [values, setValues] = useState<FormValues>(options.initial ?? {});
    return (
      <FormRenderer
        definition={definition}
        values={values}
        {...(options.patient === undefined ? {} : { patient: options.patient })}
        referenceDate="2026-12-11"
        disabled={false}
        onChange={(next) => {
          changes.push(next);
          setValues(next);
        }}
      />
    );
  }
  renderInClinic(<Harness />);
  return { changes };
}

describe("FormRenderer: one control per field kind, keyboard first (spec 04, D5)", () => {
  it("types a quantity of the catalog with its unit", async () => {
    const user = userEvent.setup();
    const { changes } = renderForm(
      formOf([{ kind: "quantity", id: "weight", labelPt: "Peso", observationCode: "WEIGHT" }]),
    );

    await user.tab();
    await user.keyboard("72,5");

    expect(document.activeElement).toBe(screen.getByLabelText("Peso"));
    expect(screen.getByText("kg")).toBeDefined();
    expect(changes.at(-1)).toEqual({ weight: 72.5 });
  });

  it("picks a single coded answer with Tab and Enter, and clears it", async () => {
    const user = userEvent.setup();
    const { changes } = renderForm(
      formOf([
        {
          kind: "coded",
          id: "feeding",
          labelPt: "Aleitamento",
          options: [
            { code: "EXCLUSIVE", labelPt: "Exclusivo" },
            { code: "MIXED", labelPt: "Misto" },
          ],
        },
      ]),
    );

    await user.tab();
    await user.keyboard("{Enter}");
    expect(changes.at(-1)).toEqual({ feeding: "EXCLUSIVE" });

    await user.click(screen.getByRole("button", { name: "Limpar Aleitamento" }));
    expect(changes.at(-1)).toEqual({ feeding: null });
    expect(screen.getByRole("group", { name: "Aleitamento" })).toBeDefined();
  });

  it("ticks several answers of a multiple coded field with Enter", async () => {
    const user = userEvent.setup();
    const { changes } = renderForm(
      formOf([
        {
          kind: "coded",
          id: "symptoms",
          labelPt: "Sintomas",
          multiple: true,
          options: [
            { code: "FEVER", labelPt: "Febre" },
            { code: "COUGH", labelPt: "Tosse" },
          ],
        },
      ]),
    );

    await user.tab();
    await user.keyboard("{Enter}");
    await user.tab();
    await user.keyboard("{Enter}");

    expect(changes.at(-1)).toEqual({ symptoms: ["FEVER", "COUGH"] });
  });

  it("chooses from a list when a coded field has many answers", async () => {
    const user = userEvent.setup();
    const options = ["A", "B", "C", "D", "E", "F"].map((code) => ({
      code,
      labelPt: `Opção ${code}`,
    }));
    const { changes } = renderForm(
      formOf([{ kind: "coded", id: "grade", labelPt: "Grau", options }]),
    );

    await user.selectOptions(screen.getByLabelText("Grau"), "Opção F");

    expect(changes.at(-1)).toEqual({ grade: "F" });
  });

  it("records a date", async () => {
    const user = userEvent.setup();
    const { changes } = renderForm(formOf([{ kind: "date", id: "lastPeriod", labelPt: "DUM" }]));

    await user.type(screen.getByLabelText("DUM"), "2026-10-01");

    expect(changes.at(-1)).toEqual({ lastPeriod: "2026-10-01" });
  });

  it("writes text and stores a cleared text as empty", async () => {
    const user = userEvent.setup();
    const { changes } = renderForm(
      formOf([
        {
          kind: "text",
          id: "exam",
          labelPt: "Exame",
          maxLength: 100,
          copyForward: true,
          multiline: true,
        },
      ]),
    );

    await user.type(screen.getByLabelText("Exame"), "Ok");
    await user.clear(screen.getByLabelText("Exame"));

    expect(changes.map((change) => change["exam"])).toEqual(["O", "Ok", null]);
  });

  it("ticks checklist items with Enter", async () => {
    const user = userEvent.setup();
    const { changes } = renderForm(
      formOf([
        {
          kind: "checklist",
          id: "reviewed",
          labelPt: "Revisado",
          items: [
            { id: "skin", labelPt: "Pele" },
            { id: "eyes", labelPt: "Olhos" },
          ],
        },
      ]),
      { initial: { reviewed: ["skin"] } },
    );

    await user.tab();
    await user.keyboard("{Enter}");
    await user.tab();
    await user.keyboard("{Enter}");

    expect(changes.at(-1)).toEqual({ reviewed: ["eyes"] });
  });

  it("shows a computed value from its inputs and never stores it", async () => {
    const user = userEvent.setup();
    const { changes } = renderForm(
      formOf([
        { kind: "date", id: "lastPeriod", labelPt: "DUM" },
        {
          kind: "computed",
          id: "dating",
          labelPt: "IG pela DUM",
          compute: "naegele_lmp",
          inputs: { lmp: "lastPeriod" },
        },
      ]),
    );
    const output = screen.getByRole("status", { name: "IG pela DUM" });
    expect(output.textContent).toBe("—");

    await user.type(screen.getByLabelText("DUM"), "2026-10-01");

    expect(output.textContent).toBe("10 semanas e 1 dia; DPP 08/07/2027");
    expect(changes.every((change) => !("dating" in change))).toBe(true);
  });

  it("adds, fills and removes entries of a repeatable field", async () => {
    const user = userEvent.setup();
    const { changes } = renderForm(
      formOf([
        {
          kind: "repeatable",
          id: "pregnancies",
          labelPt: "Gestação",
          maxItems: 1,
          fields: [
            { kind: "text", id: "outcome", labelPt: "Desfecho", maxLength: 50, copyForward: false },
          ],
        },
      ]),
    );

    await user.tab();
    await user.keyboard("{Enter}");
    const entry = screen.getByRole("group", { name: "Gestação 1" });
    await user.type(within(entry).getByLabelText("Desfecho"), "Parto");

    expect(changes.at(-1)).toEqual({ pregnancies: [{ outcome: "Parto" }] });
    expect(screen.queryByRole("button", { name: "Adicionar Gestação" })).toBeNull();

    await user.click(screen.getByRole("button", { name: "Remover Gestação 1" }));
    expect(changes.at(-1)).toEqual({ pregnancies: [] });
  });
});

describe("FormRenderer: visibility by age and sex", () => {
  const ageBounded = formOf([
    {
      kind: "quantity",
      id: "headCircumference",
      labelPt: "Perímetro cefálico",
      observationCode: "HEAD_CIRCUMFERENCE",
      visibility: { maxAgeDays: 730 },
    },
    {
      kind: "text",
      id: "occupation",
      labelPt: "Ocupação",
      maxLength: 50,
      copyForward: false,
      visibility: { minAgeDays: 5840 },
    },
  ]);
  const femaleSection = formOf(
    [{ kind: "text", id: "menarche", labelPt: "Menarca", maxLength: 50, copyForward: false }],
    {
      sex: "FEMALE",
    },
  );
  const femaleField = formOf([
    { kind: "text", id: "note", labelPt: "Nota", maxLength: 50, copyForward: false },
    { kind: "date", id: "lastPeriod", labelPt: "DUM", visibility: { sex: "FEMALE" } },
  ]);

  it("shows a field up to its maximum age only", () => {
    renderForm(ageBounded, { patient: BABY });
    expect(screen.getByLabelText("Perímetro cefálico")).toBeDefined();
    expect(screen.queryByLabelText("Ocupação")).toBeNull();
  });

  it("shows a field from its minimum age only", () => {
    renderForm(ageBounded, { patient: ADULT_MAN });
    expect(screen.queryByLabelText("Perímetro cefálico")).toBeNull();
    expect(screen.getByLabelText("Ocupação")).toBeDefined();
  });

  it("hides a section for another sex", () => {
    renderForm(femaleSection, { patient: ADULT_MAN });
    expect(screen.queryByLabelText("Menarca")).toBeNull();
  });

  it("shows a field to any of its listed sexes and hides it from the others", () => {
    const notMale = formOf([
      {
        kind: "text",
        id: "contraception",
        labelPt: "Contracepção",
        maxLength: 50,
        copyForward: false,
        visibility: { sexes: ["FEMALE", "INTERSEX", "UNKNOWN"] },
      },
    ]);
    renderForm(notMale, { patient: { ageDays: 40 * 365, sex: "INTERSEX" } });
    expect(screen.getByLabelText("Contracepção")).toBeDefined();
    cleanup();
    renderForm(notMale, { patient: ADULT_MAN });
    expect(screen.queryByLabelText("Contracepção")).toBeNull();
  });

  it("shows a field for the patient's sex and skips the hidden one in the Tab order", async () => {
    const user = userEvent.setup();
    renderForm(femaleField, { patient: ADULT_WOMAN });
    expect(screen.getByLabelText("DUM")).toBeDefined();
    renderForm(femaleField, { patient: ADULT_MAN });

    expect(screen.getAllByLabelText("Nota")).toHaveLength(2);
    expect(screen.getAllByLabelText("DUM")).toHaveLength(1);
    await user.tab();
    expect(document.activeElement).toBe(screen.getAllByLabelText("Nota")[0]);
  });
});
