import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { SpecialtyPayload, UltrassonografiaPayload } from "@/lib/clinical/clinical-schemas";
import { SpecialtyForms } from "./specialty-forms";

const ENCOUNTER_ID = "0193a1b2-0000-7000-8000-000000000001";
const PATIENT_ID = "0193a1b2-0000-7000-8000-000000000002";

const EMPTY_ULTRASOUND: UltrassonografiaPayload = {
  specialty: "ULTRASSONOGRAFIA",
  schemaVersion: 1,
  examType: "Ultrassonografia",
  clinicalIndication: null,
  equipment: null,
  probe: null,
  findingsByRegion: [],
  conclusion: null,
  recommendations: null,
};

const WRITTEN_FINDING = { region: "Tireoide", description: "Nódulo sólido de 8 mm no lobo direito." };

/** Renders a specialty form as the workspace does: every change replaces the payload. */
function renderSpecialtyForm(initial: SpecialtyPayload): {
  readonly changes: SpecialtyPayload[];
} {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () =>
      new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      }),
    ),
  );
  const changes: SpecialtyPayload[] = [];
  function Harness() {
    return (
      <SpecialtyForms
        patientId={PATIENT_ID}
        encounterId={ENCOUNTER_ID}
        clinicalRecordId={null}
        payload={changes.at(-1) ?? initial}
        disabled={false}
        onChange={(next) => {
          changes.push(next);
          rerender(<Harness />);
        }}
      />
    );
  }
  const { rerender } = render(<Harness />);
  return { changes };
}

describe("Ultrassonografia v1 report", () => {
  it("shows a report of before spec 04 read-only, as it was written", () => {
    renderSpecialtyForm({ ...EMPTY_ULTRASOUND, findingsByRegion: [WRITTEN_FINDING], conclusion: "Nódulo TI-RADS 3." });

    expect(screen.getByText("Achados — Tireoide: Nódulo sólido de 8 mm no lobo direito.")).toBeDefined();
    expect(screen.getByText("Conclusão: Nódulo TI-RADS 3.")).toBeDefined();
    expect(screen.queryByRole("textbox")).toBeNull();
  });
});

describe("Clínica Geral form", () => {
  it("records the follow-up days and leaves the vital signs to the O section", async () => {
    const user = userEvent.setup();
    const { changes } = renderSpecialtyForm({ specialty: "CLINICA_GERAL", schemaVersion: 1 });

    await user.type(screen.getByLabelText("Retorno (dias)"), "30");

    expect(changes.at(-1)).toEqual({ specialty: "CLINICA_GERAL", schemaVersion: 1, followUpDays: 30 });
    expect(screen.queryByLabelText("PA Sistólica (mmHg)")).toBeNull();
  });
});
