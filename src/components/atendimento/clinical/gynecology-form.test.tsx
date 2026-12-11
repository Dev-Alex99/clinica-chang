import { fireEvent, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, it } from "vitest";
import type { SpecialtyPayload } from "@/lib/clinical/clinical-schemas";
import type { FormPatientContext, FormValues } from "@/lib/clinical/forms/form-definition";
import { renderInClinic } from "@/test/render-in-clinic";
import { SpecialtyForms } from "./specialty-forms";

const TODAY = "2026-12-11";

function patientBorn(
  birthDate: string,
  sex: FormPatientContext["sex"] = "FEMALE",
): FormPatientContext {
  return { ageDays: Math.round((Date.parse(TODAY) - Date.parse(birthDate)) / 86_400_000), sex };
}

/** Renders the Ginecologia/Obstetrícia form as the workspace does: every change replaces the payload. */
function renderGynecologyForm(patient: FormPatientContext, values: FormValues = {}): void {
  function Harness() {
    const [payload, setPayload] = useState<SpecialtyPayload>({
      specialty: "GINECOLOGIA_OBSTETRICIA",
      schemaVersion: 1,
      values,
    });
    return (
      <SpecialtyForms
        patientId="0193a1b2-0000-7000-8000-000000000002"
        encounterId="0193a1b2-0000-7000-8000-000000000001"
        clinicalRecordId={null}
        payload={payload}
        patient={patient}
        referenceDate={TODAY}
        disabled={false}
        onChange={setPayload}
      />
    );
  }
  renderInClinic(<Harness />);
}

function screeningStatus(): HTMLElement {
  return screen.getByRole("status", { name: "Rastreamento" });
}

describe("Ginecologia/Obstetrícia form (spec 04, ticket 10)", () => {
  it("shows the gestational age and due date by Naegele as the LMP is typed", () => {
    renderGynecologyForm(patientBorn("1994-02-01"));
    const gestationalAge = screen.getByRole("status", { name: "IG e DPP pela DUM (Naegele)" });
    expect(gestationalAge.textContent).toBe("—");

    fireEvent.change(screen.getByLabelText("DUM (data da última menstruação)"), {
      target: { value: "2026-09-04" },
    });

    expect(gestationalAge.textContent).toBe("14 semanas e 0 dias; DPP 11/06/2027");
  });

  it.each<[string, FormPatientContext, FormValues, readonly string[]]>([
    ["24 years old: nothing due", patientBorn("2002-06-01"), {}, []],
    [
      "30 years old, preventivo in 2020",
      patientBorn("1996-01-01"),
      { lastCervicalScreeningDate: "2020-05-04" },
      [
        "Preventivo vencido: último em 04/05/2020, recomendado a cada 3 anos, após os dois primeiros com intervalo de 1 ano e normais (25 a 64 anos).",
      ],
    ],
    [
      "30 years old, preventivo last year",
      patientBorn("1996-01-01"),
      { lastCervicalScreeningDate: "2025-11-01" },
      [],
    ],
    [
      "52 years old, nothing recorded",
      patientBorn("1974-03-01"),
      {},
      [
        "Preventivo sem registro: recomendado a cada 3 anos, após os dois primeiros com intervalo de 1 ano e normais (25 a 64 anos).",
        "Mamografia sem registro: recomendada a cada 2 anos (50 a 74 anos).",
      ],
    ],
    [
      "70 years old, mammography in 2023",
      patientBorn("1956-07-01"),
      { lastMammographyDate: "2023-08-15" },
      ["Mamografia vencida: última em 15/08/2023, recomendada a cada 2 anos (50 a 74 anos)."],
    ],
  ])("screening reminder: %s", (_case, patient, values, expected) => {
    renderGynecologyForm(patient, values);
    expect(
      Array.from(screeningStatus().querySelectorAll("li"), (item) => item.textContent),
    ).toEqual(expected);
  });

  it("clears the reminder when the doctor types a recent preventivo date", () => {
    renderGynecologyForm(patientBorn("1996-01-01"));
    expect(screeningStatus().textContent).toContain("Preventivo sem registro");

    fireEvent.change(screen.getByLabelText("Último preventivo"), {
      target: { value: "2026-03-10" },
    });

    expect(screeningStatus().textContent).toBe("");
  });

  it("shows no gynecology field to a male patient", () => {
    renderGynecologyForm(patientBorn("1974-03-01", "MALE"));
    expect(screen.queryByLabelText("DUM (data da última menstruação)")).toBeNull();
    expect(screen.queryByRole("group", { name: "Gestação atual" })).toBeNull();
    expect(screen.queryByLabelText("Gestações (G)")).toBeNull();
    expect(screeningStatus().textContent).toBe("");
  });

  it("shows the history fields to a female patient, with their preloaded values", () => {
    renderGynecologyForm(patientBorn("1990-01-01"), {
      gravida: 2,
      contraceptiveMethod: "COPPER_IUD",
    });
    expect(screen.getByLabelText<HTMLInputElement>("Gestações (G)").value).toBe("2");
    expect(screen.getByLabelText<HTMLSelectElement>("Método contraceptivo").value).toBe(
      "COPPER_IUD",
    );
  });
});
