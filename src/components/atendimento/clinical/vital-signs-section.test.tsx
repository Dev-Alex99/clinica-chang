import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { createDraftStore } from "./draft-store";
import { emptyDraft } from "./soap-draft";
import { VitalSignsSection } from "./vital-signs-section";

const ADULT_BIRTH_DATE = "1980-05-05";

function renderSection(birthDate = ADULT_BIRTH_DATE) {
  const store = createDraftStore(emptyDraft("ALERGOLOGIA"));
  render(<VitalSignsSection store={store} patientBirthDate={birthDate} disabled={false} />);
  return store;
}

describe("Sinais vitais section of O", () => {
  it("records each vital sign through its labelled field into the draft, for any medical specialty", async () => {
    const user = userEvent.setup();
    const store = renderSection();

    await user.type(screen.getByLabelText("PA Sistólica (mmHg)"), "130");
    await user.type(screen.getByLabelText("PA Diastólica (mmHg)"), "85");
    await user.type(screen.getByLabelText("FR (irpm)"), "18");
    await user.type(screen.getByLabelText("Glicemia capilar (mg/dL)"), "102");
    await user.type(screen.getByLabelText("Peso (kg)"), "81");
    await user.type(screen.getByLabelText("Altura (cm)"), "176");

    expect(store.getSnapshot().vitalSigns).toEqual({
      bpSystolic: 130,
      bpDiastolic: 85,
      respiratoryRate: 18,
      capillaryGlucoseMgDl: 102,
      weightKg: 81,
      heightCm: 176,
    });
    expect(screen.getByText("IMC: 26,1 kg/m²")).toBeDefined();
  });

  it("shows no number in an empty field that could be read as a measured value", () => {
    const birthDate = new Date(Date.now() - 200 * 86_400_000).toISOString().slice(0, 10);
    renderSection(birthDate);
    const inputs = screen.getAllByRole("spinbutton");
    expect(inputs).toHaveLength(10);
    for (const input of inputs) {
      expect(input.getAttribute("placeholder") ?? "").not.toMatch(/\d/);
    }
  });

  it("asks for the head circumference only before the second birthday", () => {
    renderSection(ADULT_BIRTH_DATE);
    expect(screen.queryByLabelText("Perímetro cefálico (cm)")).toBeNull();
  });

  it("shows the head circumference field for a baby", () => {
    const birthDate = new Date(Date.now() - 200 * 86_400_000).toISOString().slice(0, 10);
    renderSection(birthDate);
    expect(screen.getByLabelText("Perímetro cefálico (cm)")).toBeDefined();
  });
});
