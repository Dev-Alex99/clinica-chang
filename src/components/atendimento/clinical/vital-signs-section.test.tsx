import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDraftStore } from "./draft-store";
import { emptyDraft } from "./soap-draft";
import { VitalSignsSection } from "./vital-signs-section";

const PATIENT_ID = "0193a1b2-0000-7000-8000-000000000002";
const ADULT_BIRTH_DATE = "1980-05-05";

function stubLatestVitalSigns(data: unknown): ReturnType<typeof vi.fn<typeof fetch>> {
  const fetchMock = vi.fn<typeof fetch>(async () =>
    new Response(JSON.stringify({ data }), { status: 200, headers: { "Content-Type": "application/json" } }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

function renderSection(birthDate = ADULT_BIRTH_DATE) {
  const store = createDraftStore(emptyDraft("ALERGOLOGIA"));
  render(<VitalSignsSection store={store} patientId={PATIENT_ID} patientBirthDate={birthDate} disabled={false} />);
  return store;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Sinais vitais section of O", () => {
  it("records each vital sign through its labelled field into the draft, for any medical specialty", async () => {
    stubLatestVitalSigns({ measurements: [], bmi: null });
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

  it("asks for the head circumference only before the second birthday", () => {
    stubLatestVitalSigns({ measurements: [], bmi: null });
    renderSection(ADULT_BIRTH_DATE);
    expect(screen.queryByLabelText("Perímetro cefálico (cm)")).toBeNull();
  });

  it("shows the head circumference field for a baby", () => {
    stubLatestVitalSigns({ measurements: [], bmi: null });
    const birthDate = new Date(Date.now() - 200 * 86_400_000).toISOString().slice(0, 10);
    renderSection(birthDate);
    expect(screen.getByLabelText("Perímetro cefálico (cm)")).toBeDefined();
  });

  it("shows the latest value of each code with its date, and the BMI", async () => {
    const fetchMock = stubLatestVitalSigns({
      measurements: [
        { code: "BP_SYSTOLIC", value: 128, unit: "mm[Hg]", measuredAt: "2026-11-20T14:30:00.000Z", source: "CONSULTATION" },
        { code: "WEIGHT", value: 81.5, unit: "kg", measuredAt: "2026-11-20T14:30:00.000Z", source: "CONSULTATION" },
      ],
      bmi: 26.3,
    });
    renderSection();

    const card = await screen.findByRole("region", { name: "Últimos sinais vitais" });
    expect(within(card).getByText("PA Sistólica (mmHg)")).toBeDefined();
    expect(within(card).getByText("128")).toBeDefined();
    expect(within(card).getByText("81,5")).toBeDefined();
    expect(within(card).getAllByText("20/11/2026")).toHaveLength(2);
    expect(within(card).getByText("IMC 26,3 kg/m²")).toBeDefined();
    expect(fetchMock).toHaveBeenCalledWith(`/api/v1/patients/${PATIENT_ID}/vital-signs`, expect.anything());
  });
});
