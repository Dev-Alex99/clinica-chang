import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { specialtyPayloadSchema } from "@/lib/clinical/clinical-schemas";
import type { SpecialtyPayload } from "@/lib/clinical/clinical-schemas";
import type { FormPatientContext } from "@/lib/clinical/forms/form-definition";
import { DOPPLER_CAROTID_VERTEBRAL_V1 } from "@/lib/clinical/ultrasound/definitions/doppler-carotid-vertebral-v1";
import { OBSTETRIC_V2 } from "@/lib/clinical/ultrasound/definitions/obstetric-v2";
import { registerUltrasoundExamDefinition } from "@/lib/clinical/ultrasound/exam-catalog";
import type { UltrasoundExamDefinition } from "@/lib/clinical/ultrasound/exam-definition";
import { newUltrasoundReportValues } from "@/lib/clinical/ultrasound/report-payload";
import type { UltrasoundReportValues } from "@/lib/clinical/ultrasound/report-payload";
import { testUltrasoundDefinition } from "@/test/fixtures/ultrasound-test-definition";
import { SpecialtyForms } from "../specialty-forms";

/** An exam type that exists only in this test: the renderer has no code for it. */
const DEFINITION = registerUltrasoundExamDefinition(testUltrasoundDefinition("C0FFEE"));

const NOW = "2026-12-11T12:00:00.000Z";

function templateDto(id: string, title: string, content: Record<string, unknown>) {
  return {
    id,
    professionalId: "0193a1b2-0000-7000-8000-000000000009",
    category: "ULTRASOUND_REPORT",
    scope: "PERSONAL",
    title,
    trigger: null,
    compatible: true,
    content,
    isOwn: true,
    canEdit: true,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function renderReport(
  templates: readonly unknown[] = [],
  patient?: FormPatientContext,
  definition: UltrasoundExamDefinition = DEFINITION,
  values: UltrasoundReportValues = newUltrasoundReportValues(definition),
): { readonly changes: SpecialtyPayload[] } {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input) => {
      const data = String(input).startsWith("/api/v1/templates") ? templates : [];
      return new Response(JSON.stringify({ data }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }),
  );
  const initial: SpecialtyPayload = {
    specialty: "ULTRASSONOGRAFIA",
    schemaVersion: 2,
    values,
  };
  const changes: SpecialtyPayload[] = [];
  function Harness() {
    return (
      <SpecialtyForms
        patientId="0193a1b2-0000-7000-8000-000000000002"
        encounterId="0193a1b2-0000-7000-8000-000000000001"
        clinicalRecordId={null}
        payload={changes.at(-1) ?? initial}
        patient={patient}
        referenceDate="2026-12-11"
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

function lastValues(changes: readonly SpecialtyPayload[]) {
  const last = changes.at(-1);
  if (last?.specialty !== "ULTRASSONOGRAFIA" || last.schemaVersion !== 2)
    throw new Error("Expected a v2 report");
  return last.values;
}

describe("generic ultrasound report renderer (spec 04, D8)", () => {
  it("renders a data-only exam type: phrases, measurements, computed volume and a points classification", async () => {
    const user = userEvent.setup();
    const { changes } = renderReport();

    const lesionsText = screen.getByRole("textbox", { name: "Achados — Lesões" });
    expect(lesionsText).toHaveProperty("value", "Ausência de lesões focais.");
    await user.click(
      within(screen.getByRole("group", { name: "Frases para Lesões" })).getByRole("button", {
        name: "Lesões focais descritas abaixo.",
      }),
    );
    expect(screen.getByRole("textbox", { name: "Achados — Lesões" })).toHaveProperty(
      "value",
      "Lesões focais descritas abaixo.",
    );

    const lesion = screen.getByRole("group", { name: "Lesão 1" });
    await user.type(within(lesion).getByRole("textbox", { name: "Comprimento (cm)" }), "2");
    await user.type(within(lesion).getByRole("textbox", { name: "Largura (cm)" }), "1,5");
    await user.type(within(lesion).getByRole("textbox", { name: "Espessura (cm)" }), "1");
    expect(within(lesion).getByText("1,57 mL")).toBeDefined();

    const score = within(lesion).getByRole("group", { name: "Escore de teste — Lesão 1" });
    await user.click(within(score).getByRole("radio", { name: "Sólida (2)" }));
    await user.click(within(score).getByRole("checkbox", { name: "Focos puntiformes (3)" }));
    expect(within(score).getByRole("status").textContent).toBe("Proposta: Nível 3 (5 pontos)");
    const category = within(score).getByRole("combobox", {
      name: "Categoria — Escore de teste — Lesão 1",
    });
    expect(category).toHaveProperty("value", "L3");

    await user.selectOptions(category, "L2");
    await user.click(screen.getByRole("button", { name: "+ Adicionar Lesão" }));
    expect(screen.getByRole("group", { name: "Lesão 2" })).toBeDefined();

    const values = lastValues(changes);
    expect(values.measurements).toEqual(
      expect.arrayContaining([
        { measurementId: "lesion_length", item: 1, value: 2 },
        { measurementId: "lesion_width", item: 1, value: 1.5 },
        { measurementId: "lesion_depth", item: 1, value: 1 },
      ]),
    );
    expect(values.classifications).toEqual([
      {
        classificationId: "lesion_score",
        item: 1,
        answers: { composition: ["SOLID"], foci: ["PUNCTATE"] },
        category: "L2",
      },
    ]);
    expect(specialtyPayloadSchema.safeParse(changes.at(-1)).success).toBe(true);
  });

  it("answers a coded field per item from its closed list, and clears it", async () => {
    const user = userEvent.setup();
    const { changes } = renderReport();

    const lesion = screen.getByRole("group", { name: "Lesão 1" });
    const vascularity = within(lesion).getByRole("combobox", { name: "Vascularização ao Doppler" });
    expect(
      within(vascularity)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["Não informado", "Ausente", "Presente"]);
    await user.selectOptions(vascularity, "PRESENT");
    expect(lastValues(changes).codedValues).toEqual([
      { fieldId: "lesion_vascularity", item: 1, code: "PRESENT" },
    ]);
    expect(specialtyPayloadSchema.safeParse(changes.at(-1)).success).toBe(true);

    await user.selectOptions(
      within(screen.getByRole("group", { name: "Lesão 1" })).getByRole("combobox", {
        name: "Vascularização ao Doppler",
      }),
      "",
    );
    expect(lastValues(changes).codedValues).toEqual([]);
  });

  it("proposes a categorical grade from threshold rules while the values are typed; the doctor's choice stays", async () => {
    const user = userEvent.setup();
    const { changes } = renderReport([], undefined, DOPPLER_CAROTID_VERTEBRAL_V1);
    const grade = () =>
      screen.getByRole("group", { name: "Grau de estenose da ACI direita (critérios SRU 2003)" });

    expect(within(grade()).getByRole("status").textContent).toBe(
      "Proposta: informe as medidas e achados usados pelos critérios.",
    );
    await user.type(screen.getByRole("textbox", { name: "ACI direita — VPS (cm/s)" }), "300");
    // A velocity alone proposes nothing: the 50–69% and ≥ 70% grades need a visible plaque (review N22).
    expect(within(grade()).getByRole("status").textContent).toBe(
      "Proposta: informe as medidas e achados usados pelos critérios.",
    );
    await user.selectOptions(
      screen.getByRole("combobox", { name: "ACI direita — placa ou espessamento intimal visível" }),
      "PRESENT",
    );
    expect(within(grade()).getByRole("status").textContent).toBe(
      "Proposta pelos critérios: Estenose ≥ 70%, sem suboclusão",
    );
    const category = within(grade()).getByRole("combobox", {
      name: "Categoria — Grau de estenose da ACI direita (critérios SRU 2003)",
    });
    expect(category).toHaveProperty("value", "GE70");

    await user.selectOptions(category, "NEAR_OCCLUSION");
    await user.type(
      screen.getByRole("textbox", { name: "ACI direita — VPS (cm/s)" }),
      "{Backspace}{Backspace}",
    );
    expect(lastValues(changes).classifications).toEqual([
      {
        classificationId: "right_ica_stenosis",
        item: null,
        answers: {},
        category: "NEAR_OCCLUSION",
      },
    ]);
  });

  it("takes the LMP and the exam date and shows GA by the LMP beside GA by biometry", async () => {
    const user = userEvent.setup();
    const { changes } = renderReport([], { ageDays: 12_000, sex: "FEMALE" }, OBSTETRIC_V2);

    await user.type(screen.getByLabelText("Data da última menstruação (DUM)"), "2026-07-01");
    await user.click(
      screen.getByRole("button", { name: "Data do exame: usar a data da consulta (11/12/2026)" }),
    );
    expect(lastValues(changes).dates).toEqual({ lmp: "2026-07-01", exam_date: "2026-12-11" });
    expect(screen.getByText("23 semanas e 2 dias; DPP 07/04/2027")).toBeDefined();
    expect(screen.getByText("IG pela biometria (DBP, CC, CA, CF; Hadlock):")).toBeDefined();
    expect(specialtyPayloadSchema.safeParse(changes.at(-1)).success).toBe(true);
  });

  it("offers the obstetric exam type only to a female patient", () => {
    renderReport([], { ageDays: 12_000, sex: "MALE" });
    const maleOptions = within(
      screen.getByRole("combobox", { name: "Tipo de exame" }),
    ).getAllByRole("option");
    expect(maleOptions.map((option) => option.getAttribute("value"))).not.toContain("obstetric@2");
    expect(maleOptions.map((option) => option.getAttribute("value"))).toContain("thyroid@1");
    cleanup();

    renderReport([], { ageDays: 12_000, sex: "FEMALE" });
    const femaleOptions = within(
      screen.getByRole("combobox", { name: "Tipo de exame" }),
    ).getAllByRole("option");
    expect(femaleOptions.map((option) => option.getAttribute("value"))).toContain("obstetric@2");
  });

  it("asks before replacing written findings with another exam type", async () => {
    const user = userEvent.setup();
    const { changes } = renderReport();
    await user.type(screen.getByRole("textbox", { name: "Impressão diagnóstica" }), " Revisar.");
    const before = changes.length;

    await user.selectOptions(screen.getByRole("combobox", { name: "Tipo de exame" }), "thyroid@1");
    const dialog = screen.getByRole("dialog", { name: "Substituir o laudo atual?" });
    await user.click(within(dialog).getByRole("button", { name: "Cancelar" }));
    expect(changes).toHaveLength(before);

    await user.selectOptions(screen.getByRole("combobox", { name: "Tipo de exame" }), "thyroid@1");
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Substituir" }),
    );
    expect(lastValues(changes)).toMatchObject({
      examTemplateKey: "thyroid",
      impression: "Glândula tireoide de aspecto ultrassonográfico normal.",
    });
    expect(screen.getByRole("textbox", { name: "Achados — Lobo Direito" })).toBeDefined();
  });

  it("applies a personal template that declares this exam type over its regions and impression", async () => {
    const user = userEvent.setup();
    const { changes } = renderReport([
      templateDto("t1", "Lesão cística", {
        examTemplateKey: DEFINITION.key,
        findings: ["Lesões: Lesão cística simples.", "Lesão 1 — Comprimento: 2,0 cm"],
        impression: "Lesão cística de aspecto benigno.",
      }),
      templateDto("t2", "Abdome normal", {
        examTemplateKey: "abdomen_total",
        findings: ["Fígado: Normal."],
      }),
    ]);

    await user.click(await screen.findByRole("button", { name: "Lesão cística" }));

    expect(screen.getByRole("link", { name: "Gerenciar modelos" }).getAttribute("href")).toBe(
      "/atendimento/modelos",
    );
    expect(screen.queryByRole("button", { name: "Abdome normal" })).toBeNull();
    expect(lastValues(changes)).toMatchObject({
      findingsByRegion: {
        general: "Estruturas de aspecto habitual.",
        lesions: "Lesão cística simples.",
      },
      measurements: [],
      impression: "Lesão cística de aspecto benigno.",
    });
  });

  it("also offers a spec-03 personal template that declares no exam type (review N29)", async () => {
    const user = userEvent.setup();
    const { changes } = renderReport([
      templateDto("t3", "Laudo antigo", {
        findings: ["Lesões: Sem lesões focais."],
        impression: "Exame sem alterações.",
      }),
    ]);

    await user.click(await screen.findByRole("button", { name: "Laudo antigo" }));

    expect(lastValues(changes)).toMatchObject({
      findingsByRegion: { lesions: "Sem lesões focais." },
      impression: "Exame sem alterações.",
    });
  });
});

/** The `<details>` that holds a region of the report. */
function regionOf(label: string): HTMLDetailsElement {
  const textbox = screen.getByRole("textbox", { name: `Achados — ${label}` });
  const region = textbox.closest("details");
  if (region === null) throw new Error(`The region ${label} must be collapsible`);
  return region;
}

describe("ultrasound report regions: index, collapse and normal summary (spec 05, ticket 09)", () => {
  it("folds the regions still at their normal phrase, lists them as normal and indexes every region", () => {
    renderReport();

    expect(screen.getByText("Normais: Avaliação Geral, Lesões")).toBeDefined();
    expect(regionOf("Avaliação Geral").open).toBe(false);
    expect(regionOf("Lesões").open).toBe(false);
    const index = screen.getByRole("navigation", { name: "Regiões do laudo" });
    const links = within(index).getAllByRole("link");
    expect(links.map((link) => link.textContent)).toEqual([
      "Avaliação Geral — normal",
      "Lesões — normal",
    ]);
    expect(links[1]?.getAttribute("href")).toBe(`#${regionOf("Lesões").id}`);
  });

  it("keeps a described region open and out of the normal summary, without changing the data", () => {
    const values = {
      ...newUltrasoundReportValues(DEFINITION),
      findingsByRegion: {
        general: "Estruturas de aspecto habitual.",
        lesions: "Lesões focais descritas abaixo.",
      },
    };
    const { changes } = renderReport([], undefined, DEFINITION, values);

    expect(screen.getByText("Normais: Avaliação Geral")).toBeDefined();
    expect(regionOf("Lesões").open).toBe(true);
    expect(regionOf("Avaliação Geral").open).toBe(false);
    expect(changes).toEqual([]);
  });

  it("opens a folded region from the index", async () => {
    const user = userEvent.setup();
    renderReport();

    await user.click(
      within(screen.getByRole("navigation", { name: "Regiões do laudo" })).getByRole("link", {
        name: "Lesões — normal",
      }),
    );

    expect(regionOf("Lesões").open).toBe(true);
  });
});
