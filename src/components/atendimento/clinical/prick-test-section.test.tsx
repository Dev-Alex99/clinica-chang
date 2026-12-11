import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { AlergologiaV2Payload, SpecialtyPayload } from "@/lib/clinical/clinical-schemas";
import { createDefaultSpecialtyPayload } from "@/lib/clinical/specialty-form-key";
import { SpecialtyForms } from "./specialty-forms";

/** Renders the Alergologia form as the workspace does: every change replaces the payload. */
function renderAllergyForm(initial: SpecialtyPayload): { readonly latest: () => SpecialtyPayload } {
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ data: [] }), { status: 200 })),
  );
  const changes: SpecialtyPayload[] = [];
  function Harness() {
    return (
      <SpecialtyForms
        patientId="0193a1b2-0000-7000-8000-000000000002"
        encounterId="0193a1b2-0000-7000-8000-000000000001"
        clinicalRecordId={null}
        payload={changes.at(-1) ?? initial}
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
  return { latest: () => changes.at(-1) ?? initial };
}

function prickTestOf(payload: SpecialtyPayload) {
  if (payload.specialty !== "ALERGOLOGIA" || payload.schemaVersion !== 2) {
    throw new Error("Expected an Alergologia v2 payload");
  }
  return payload.values.prickTest;
}

describe("Prick test 2.0 in the Alergologia form", () => {
  it("fills the grid from a panel, records the controls and wheals and shows the calculated interpretation", async () => {
    const user = userEvent.setup();
    const form = renderAllergyForm(createDefaultSpecialtyPayload("ALERGOLOGIA"));

    await user.click(screen.getByRole("radio", { name: "Aeroalérgenos padrão" }));
    const grid = screen.getByRole("table", { name: "Resultados do prick test" });
    expect(
      within(grid).getByRole("rowheader", { name: "Dermatophagoides pteronyssinus" }),
    ).toBeDefined();

    await user.type(
      screen.getByRole("textbox", { name: "Controle positivo — histamina (mm)" }),
      "6",
    );
    await user.type(
      screen.getByRole("textbox", { name: "Controle negativo — solução salina (mm)" }),
      "0,5",
    );
    await user.type(
      screen.getByRole("textbox", { name: "Pápula de Dermatophagoides pteronyssinus (mm)" }),
      "4",
    );
    await user.type(
      screen.getByRole("textbox", { name: "Eritema de Dermatophagoides pteronyssinus (mm)" }),
      "15",
    );
    await user.type(screen.getByRole("textbox", { name: "Pápula de Epitélio de gato (mm)" }), "3");

    const mite = within(grid).getByRole("row", { name: /Dermatophagoides pteronyssinus/ });
    expect(within(mite).getByText("Positivo")).toBeDefined();
    const cat = within(grid).getByRole("row", { name: /Epitélio de gato/ });
    expect(within(cat).getByText("Negativo")).toBeDefined();

    const prickTest = prickTestOf(form.latest());
    expect(prickTest).toMatchObject({
      panelKey: "AEROALLERGENS_STANDARD",
      positiveControlMm: 6,
      negativeControlMm: 0.5,
    });
    expect(prickTest?.results[0]).toEqual({
      allergen: "Dermatophagoides pteronyssinus",
      whealMm: 4,
      erythemaMm: 15,
      interpretation: null,
    });
  });

  it("lets the doctor mark a result Duvidoso", async () => {
    const user = userEvent.setup();
    const initial: AlergologiaV2Payload = {
      specialty: "ALERGOLOGIA",
      schemaVersion: 2,
      values: {
        triggers: [],
        prickTest: {
          panelKey: "CUSTOM",
          antihistamineSuspended: "YES",
          positiveControlMm: 5,
          negativeControlMm: 0,
          results: [{ allergen: "Látex", whealMm: 3, erythemaMm: null, interpretation: null }],
        },
      },
    };
    const form = renderAllergyForm(initial);

    await user.click(screen.getByRole("checkbox", { name: "Marcar Látex como duvidoso" }));

    const row = screen.getByRole("row", { name: /Látex/ });
    expect(within(row).getByText("Duvidoso")).toBeDefined();
    expect(prickTestOf(form.latest())?.results[0]?.interpretation).toBe("EQUIVOCAL");
  });

  it("warns, without blocking, when the patient did not suspend antihistamines", async () => {
    const user = userEvent.setup();
    renderAllergyForm(createDefaultSpecialtyPayload("ALERGOLOGIA"));
    await user.click(screen.getByRole("radio", { name: "Alimentos" }));

    expect(screen.queryByText(/não suspendeu os anti-histamínicos/)).toBeNull();
    await user.click(screen.getByRole("radio", { name: "Não" }));

    expect(screen.getByRole("status").textContent).toContain(
      "Paciente não suspendeu os anti-histamínicos: o prick test pode dar falso negativo.",
    );
  });

  it("reads a small wheal as not interpretable while the histamine control did not react", async () => {
    const user = userEvent.setup();
    renderAllergyForm(createDefaultSpecialtyPayload("ALERGOLOGIA"));
    await user.click(screen.getByRole("radio", { name: "Alimentos" }));
    await user.click(screen.getByRole("radio", { name: "Sim" }));

    await user.type(
      screen.getByRole("textbox", { name: "Controle positivo — histamina (mm)" }),
      "1",
    );
    await user.type(
      screen.getByRole("textbox", { name: "Controle negativo — solução salina (mm)" }),
      "0",
    );
    await user.type(screen.getByRole("textbox", { name: "Pápula de Leite de vaca (mm)" }), "1");

    const row = screen.getByRole("row", { name: /Leite de vaca/ });
    expect(within(row).getByText("Não interpretável")).toBeDefined();
    expect(within(row).queryByText("Negativo")).toBeNull();
    expect(screen.getByRole("status").textContent).toContain(
      "Controle positivo não reativo: resultados negativos não interpretáveis.",
    );
  });

  it("leaves the immunotherapy protocol and anaphylaxis plan fields to v1 prontuários", () => {
    renderAllergyForm(createDefaultSpecialtyPayload("ALERGOLOGIA"));
    expect(screen.queryByText("Protocolo de Imunoterapia")).toBeNull();
    expect(screen.queryByText("Plano de Ação de Anafilaxia")).toBeNull();
  });

  it("still shows a v1 prontuário's simple prick grid", () => {
    renderAllergyForm({
      specialty: "ALERGOLOGIA",
      schemaVersion: 1,
      triggers: [],
      prickTestResults: [{ allergen: "D. farinae", whealMm: 5, positive: true }],
    });

    const row = screen.getByRole("row", { name: /D\. farinae/ });
    expect(within(row).getByText("Positivo")).toBeDefined();
    expect(screen.queryByRole("radio", { name: "Aeroalérgenos padrão" })).toBeNull();
    expect(screen.getByText("Protocolo de Imunoterapia")).toBeDefined();
    expect(screen.getByText("Plano de Ação de Anafilaxia")).toBeDefined();
  });
});
