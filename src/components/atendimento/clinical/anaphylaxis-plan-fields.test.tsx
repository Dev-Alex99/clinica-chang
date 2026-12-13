import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderInClinic } from "@/test/render-in-clinic";
import { DocumentsPanel } from "./documents-panel";

const ENCOUNTER_ID = "0193a1b2-0000-7000-8000-000000000001";
const PATIENT_ID = "0193a1b2-0000-7000-8000-000000000002";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function allergy(
  id: string,
  substance: string,
  verification: "CONFIRMED" | "SUSPECTED",
  status = "ACTIVE",
) {
  return {
    id,
    patientId: PATIENT_ID,
    category: "FOOD",
    substance,
    reaction: null,
    severity: "SEVERE",
    status,
    verification,
    recordedAt: "2026-12-01T12:00:00.000Z",
    updatedAt: "2026-12-01T12:00:00.000Z",
  };
}

function renderPanel(): void {
  renderInClinic(
    <DocumentsPanel
      encounterId={ENCOUNTER_ID}
      patientId={PATIENT_ID}
      primaryCid10Code={null}
      specialtyPayload={{
        specialty: "CLINICA_GERAL",
        schemaVersion: 1,
        vitals: {},
        physicalExam: null,
        followUpDays: null,
      }}
    />,
  );
}

describe("Plano de Ação de Anafilaxia in the documents panel (spec 04, D7)", () => {
  it("previews only the confirmed allergies and issues the plan with the rescue medication", async () => {
    const user = userEvent.setup();
    const issued: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (input, init) => {
        const url = String(input);
        if (url === `/api/v1/patients/${PATIENT_ID}/allergies`) {
          return jsonResponse({
            data: [
              allergy("a1", "Amendoim", "CONFIRMED"),
              allergy("a2", "Camarão", "SUSPECTED"),
              allergy("a3", "Ovo", "CONFIRMED", "RESOLVED"),
            ],
            patientReported: [],
          });
        }
        if (url === "/api/v1/documents" && init?.method === "POST") {
          issued.push(JSON.parse(String(init.body)));
          return jsonResponse({ data: { id: "doc" } }, 201);
        }
        return jsonResponse({ data: [] });
      }),
    );

    renderPanel();
    await user.selectOptions(
      screen.getByLabelText("Tipo de Documento"),
      "Plano de Ação de Anafilaxia",
    );

    const allergens = await screen.findByRole("list", { name: "Alérgenos do plano" });
    expect(
      within(allergens)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["Amendoim"]);

    await user.type(
      screen.getByRole("textbox", { name: "Medicação de resgate" }),
      "Adrenalina autoinjetável IM",
    );
    await user.click(screen.getByRole("button", { name: "Emitir Documento (PDF)" }));

    await screen.findByText("Documento emitido com sucesso e disponível em PDF.");
    expect(issued).toEqual([
      expect.objectContaining({
        encounterId: ENCOUNTER_ID,
        documentType: "ANAPHYLAXIS_ACTION_PLAN",
        rescueMedication: "Adrenalina autoinjetável IM",
        idempotencyKey: expect.any(String),
      }),
    ]);
  });

  it("warns when the patient has no confirmed allergy", async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (input) =>
        String(input) === `/api/v1/patients/${PATIENT_ID}/allergies`
          ? jsonResponse({ data: [allergy("a2", "Camarão", "SUSPECTED")], patientReported: [] })
          : jsonResponse({ data: [] }),
      ),
    );

    renderPanel();
    await user.selectOptions(
      screen.getByLabelText("Tipo de Documento"),
      "Plano de Ação de Anafilaxia",
    );

    await screen.findByText(/Nenhuma alergia confirmada e ativa/);
  });
});
