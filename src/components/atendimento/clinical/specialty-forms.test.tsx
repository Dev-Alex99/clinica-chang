import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { SpecialtyPayload, UltrassonografiaPayload } from "@/lib/clinical/clinical-schemas";
import { SpecialtyForms } from "./specialty-forms";

const ENCOUNTER_ID = "0193a1b2-0000-7000-8000-000000000001";
const PATIENT_ID = "0193a1b2-0000-7000-8000-000000000002";
const REPLACE_QUESTION = "Substituir os achados atuais pelo modelo?";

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

describe("Ultrassom quick templates", () => {
  it("keeps the written findings when the doctor cancels replacing them with a template", async () => {
    const user = userEvent.setup();
    const { changes } = renderSpecialtyForm({
      ...EMPTY_ULTRASOUND,
      findingsByRegion: [WRITTEN_FINDING],
    });

    await user.click(screen.getByRole("button", { name: "Abdome Total" }));
    const dialog = screen.getByRole("dialog", { name: REPLACE_QUESTION });
    await user.click(within(dialog).getByRole("button", { name: "Cancelar" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(changes).toEqual([]);
    expect(screen.getByDisplayValue(WRITTEN_FINDING.description)).toBeDefined();
  });

  it("asks before replacing a written conclusion and applies the template once confirmed", async () => {
    const user = userEvent.setup();
    const { changes } = renderSpecialtyForm({
      ...EMPTY_ULTRASOUND,
      conclusion: "Exame dentro dos limites da normalidade.",
    });

    await user.click(screen.getByRole("button", { name: "Abdome Total" }));
    const dialog = screen.getByRole("dialog", { name: REPLACE_QUESTION });
    await user.click(within(dialog).getByRole("button", { name: "Substituir" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      specialty: "ULTRASSONOGRAFIA",
      examType: "Ultrassonografia de Abdome Total",
    });
  });

  it("applies a template to an empty form without asking", async () => {
    const user = userEvent.setup();
    const { changes } = renderSpecialtyForm(EMPTY_ULTRASOUND);

    await user.click(screen.getByRole("button", { name: "Abdome Total" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ examType: "Ultrassonografia de Abdome Total" });
  });
});

describe("Clínica Geral vitals", () => {
  it("records each vital sign through its labelled field", async () => {
    const user = userEvent.setup();
    const { changes } = renderSpecialtyForm({ specialty: "CLINICA_GERAL", schemaVersion: 1 });

    await user.type(screen.getByLabelText("PA Sistólica (mmHg)"), "130");
    await user.type(screen.getByLabelText("PA Diastólica (mmHg)"), "85");
    await user.type(screen.getByLabelText("FC (bpm)"), "72");
    await user.type(screen.getByLabelText("Retorno (dias)"), "30");

    expect(changes.at(-1)).toMatchObject({
      vitals: { bpSystolic: 130, bpDiastolic: 85, heartRate: 72 },
      followUpDays: 30,
    });
  });
});
