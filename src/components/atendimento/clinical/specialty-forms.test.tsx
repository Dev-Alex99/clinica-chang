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

const WRITTEN_FINDING = {
  region: "Tireoide",
  description: "Nódulo sólido de 8 mm no lobo direito.",
};

function attachmentDto(id: string, fileName: string, mimeType: string) {
  return {
    id,
    patientId: PATIENT_ID,
    encounterId: ENCOUNTER_ID,
    clinicalRecordId: null,
    category: "ULTRASOUND_IMAGE",
    fileName,
    mimeType,
    sizeBytes: 2048,
    sha256Checksum: "0".repeat(64),
    createdAt: "2026-11-30T14:00:00.000Z",
  };
}

interface RenderOptions {
  /** A signed record, or one of another professional: the workspace passes `disabled`. */
  readonly disabled?: boolean;
  /** What `GET /api/v1/attachments?encounterId=…` answers. */
  readonly attachments?: readonly unknown[];
}

/** Renders a specialty form as the workspace does: every change replaces the payload. */
function renderSpecialtyForm(
  initial: SpecialtyPayload,
  options: RenderOptions = {},
): {
  readonly changes: SpecialtyPayload[];
} {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input) => {
      const data = String(input).startsWith("/api/v1/attachments")
        ? (options.attachments ?? [])
        : [];
      return new Response(JSON.stringify({ data }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
  const changes: SpecialtyPayload[] = [];
  function Harness() {
    return (
      <SpecialtyForms
        patientId={PATIENT_ID}
        encounterId={ENCOUNTER_ID}
        clinicalRecordId={null}
        payload={changes.at(-1) ?? initial}
        referenceDate="2026-12-11"
        disabled={options.disabled ?? false}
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
  it("shows a signed report of before spec 04 read-only, as it was written", () => {
    renderSpecialtyForm(
      {
        ...EMPTY_ULTRASOUND,
        findingsByRegion: [WRITTEN_FINDING, WRITTEN_FINDING],
        conclusion: "Nódulo TI-RADS 3.",
      },
      { disabled: true },
    );

    expect(
      screen.getAllByText("Achados — Tireoide: Nódulo sólido de 8 mm no lobo direito."),
    ).toHaveLength(2);
    expect(screen.getByText("Conclusão: Nódulo TI-RADS 3.")).toBeDefined();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("lets a draft opened at deploy be finished with its own version", async () => {
    const user = userEvent.setup();
    const { changes } = renderSpecialtyForm({
      ...EMPTY_ULTRASOUND,
      findingsByRegion: [WRITTEN_FINDING],
    });

    await user.type(screen.getByLabelText("Descrição do achado 1"), " Sem fluxo ao Doppler.");
    await user.type(screen.getByLabelText("Nova região"), "Linfonodos");
    await user.type(screen.getByLabelText("Descrição do novo achado"), "Sem linfonodomegalias.");
    await user.click(screen.getByRole("button", { name: "Adicionar achado" }));
    await user.type(screen.getByLabelText("Conclusão / Impressão diagnóstica"), "TI-RADS 3.");

    expect(changes.at(-1)).toEqual({
      ...EMPTY_ULTRASOUND,
      findingsByRegion: [
        {
          region: "Tireoide",
          description: "Nódulo sólido de 8 mm no lobo direito. Sem fluxo ao Doppler.",
        },
        { region: "Linfonodos", description: "Sem linfonodomegalias." },
      ],
      conclusion: "TI-RADS 3.",
    });
  });

  it("lists every file of the encounter, images included, so pre-deploy photos stay reachable", async () => {
    renderSpecialtyForm(EMPTY_ULTRASOUND, {
      disabled: true,
      attachments: [
        attachmentDto("0193a1b2-0000-7000-8000-0000000000a1", "tireoide-corte-1.jpg", "image/jpeg"),
        attachmentDto(
          "0193a1b2-0000-7000-8000-0000000000a2",
          "laudo-externo.pdf",
          "application/pdf",
        ),
      ],
    });

    const image = await screen.findByRole("link", { name: "Visualizar tireoide-corte-1.jpg" });
    expect(image.getAttribute("href")).toBe(
      "/api/v1/attachments/0193a1b2-0000-7000-8000-0000000000a1",
    );
    expect(screen.getByRole("link", { name: "Visualizar laudo-externo.pdf" })).toBeDefined();
  });
});

describe("Clínica Geral form", () => {
  it("paints v2 on the form engine with the same fields, and keeps the dose calculator", async () => {
    const user = userEvent.setup();
    const { changes } = renderSpecialtyForm({
      specialty: "CLINICA_GERAL",
      schemaVersion: 2,
      values: {},
    });

    await user.type(screen.getByLabelText("Retorno (dias)"), "30");
    await user.type(screen.getByLabelText("Exame Físico Detalhado"), "ACV");

    expect(changes.at(-1)).toEqual({
      specialty: "CLINICA_GERAL",
      schemaVersion: 2,
      values: { followUpDays: 30, physicalExam: "ACV" },
    });
    expect(screen.getByText("Formulário: Clínica Geral")).toBeDefined();
    expect(screen.queryByLabelText("PA Sistólica (mmHg)")).toBeNull();
    expect(screen.getAllByRole("heading").map((heading) => heading.textContent)).toContain(
      "Seção Clínica da Especialidade",
    );
  });

  it("still opens a v1 draft with its own version: records the follow-up days and leaves the vital signs to the O section", async () => {
    const user = userEvent.setup();
    const { changes } = renderSpecialtyForm({ specialty: "CLINICA_GERAL", schemaVersion: 1 });

    await user.type(screen.getByLabelText("Retorno (dias)"), "30");

    expect(changes.at(-1)).toEqual({
      specialty: "CLINICA_GERAL",
      schemaVersion: 1,
      followUpDays: 30,
    });
    expect(screen.queryByLabelText("PA Sistólica (mmHg)")).toBeNull();
  });
});
