import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DocumentsPanel } from "./documents-panel";

const ENCOUNTER_ID = "0193a1b2-0000-7000-8000-000000000001";
const PATIENT_ID = "0193a1b2-0000-7000-8000-000000000002";
const PROFESSIONAL_ID = "0193a1b2-0000-7000-8000-000000000003";

const ENCOUNTER_DOCUMENTS_URL = `/api/v1/documents?encounterId=${ENCOUNTER_ID}`;
const UNEXPECTED_RESPONSE = "Resposta inesperada do servidor. Recarregue a página.";

/** A prescription exactly as `GET /api/v1/documents` serializes it for a doctor. */
function serverPrescription() {
  return {
    id: "0193a1b2-0000-7000-8000-000000000010",
    encounterId: ENCOUNTER_ID,
    patientId: PATIENT_ID,
    professionalId: PROFESSIONAL_ID,
    documentType: "PRESCRIPTION",
    verificationCode: "RX-7Q2M-9K4D",
    releasedForReception: true,
    pdfSha256: "a".repeat(64),
    issuedAt: "2026-12-10T12:30:00.000Z",
    revokedAt: null,
    revocationReason: null,
    payload: {
      schemaVersion: 1,
      title: "Receituário Médico",
      body: "",
      releasedForReception: true,
      prescriptionCategory: "SIMPLE",
      items: [{ medication: "Amoxicilina 500 mg", dosage: "1 cápsula", frequency: "8/8h" }],
    },
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** Answers the encounter's document list with `documentsBody`; every other list is empty. */
function fakeDocumentsApi(documentsBody: unknown): void {
  const fetchMock = vi.fn<typeof fetch>(async (input) => {
    if (String(input) === ENCOUNTER_DOCUMENTS_URL) {
      return jsonResponse(documentsBody);
    }
    if (String(input) === `/api/v1/patients/${PATIENT_ID}/allergies`) {
      return jsonResponse({ data: [], patientReported: [] });
    }
    return jsonResponse({ data: [] });
  });
  vi.stubGlobal("fetch", fetchMock);
}

function renderPanel(): void {
  render(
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

describe("DocumentsPanel", () => {
  it("lists the documents issued in the encounter", async () => {
    fakeDocumentsApi({ data: [serverPrescription()] });

    renderPanel();

    await screen.findByText("Emitidos neste Atendimento (1)");
    screen.getByText(/RX-7Q2M-9K4D/);
  });

  it("shows the pt-BR error and lists nothing when the document list is malformed", async () => {
    fakeDocumentsApi({
      data: [serverPrescription(), { ...serverPrescription(), documentType: "RECEITA_AZUL" }],
    });

    renderPanel();

    await screen.findByText(UNEXPECTED_RESPONSE);
    screen.getByText("Emitidos neste Atendimento (0)");
    expect(screen.queryByText(/RX-7Q2M-9K4D/)).toBeNull();
  });

  it("asks for a clinical justification when the server reports a critical alert and reissues with the override", async () => {
    const user = userEvent.setup();
    const criticalAlert = {
      id: "allergy_cross_reactivity::beta_lactam_penicillin::amoxicilina 500 mg::penicilina",
      kind: "ALLERGY_CROSS_REACTIVITY",
      severity: "CRITICAL",
      medicationName: "Amoxicilina 500 mg",
      conflictingWith: "Penicilina",
      titlePt: "Reatividade cruzada (Beta-lactâmicos (Penicilinas))",
      messagePt: "Paciente com alergia a \"Penicilina\". \"Amoxicilina 500 mg\" pertence à mesma classe.",
    };
    const justification = "Teste de provocação negativo; benefício supera o risco.";
    const issueRequests: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (input, init) => {
        if (String(input) === `/api/v1/patients/${PATIENT_ID}/allergies`) {
          return jsonResponse({ data: [], patientReported: [] });
        }
        if (String(input) !== "/api/v1/documents" || init?.method !== "POST") {
          return jsonResponse({ data: [] });
        }
        const requestBody: unknown = JSON.parse(String(init.body));
        issueRequests.push(requestBody);
        if (issueRequests.length === 1) {
          return jsonResponse(
            {
              error: {
                code: "PRESCRIPTION_SAFETY_ACK_REQUIRED",
                message: "Há alertas críticos de segurança nesta receita. Revise e justifique para emitir.",
                alerts: [criticalAlert],
              },
            },
            422,
          );
        }
        return jsonResponse({ data: serverPrescription() }, 201);
      }),
    );

    renderPanel();
    await user.type(
      screen.getByRole("combobox", { name: "Buscar medicamento no catálogo" }),
      "Amoxicilina 500 mg",
    );
    await user.click(screen.getByRole("button", { name: "+ Adicionar Medicamento" }));
    await user.click(screen.getByRole("button", { name: "Emitir Documento (PDF)" }));

    const dialog = await screen.findByRole("dialog", { name: "Alertas críticos de segurança" });
    within(dialog).getByText(criticalAlert.titlePt);
    const confirm = within(dialog).getByRole("button", { name: "Emitir com justificativa" });

    await user.click(confirm);
    within(dialog).getByText("Informe a justificativa clínica (mínimo de 10 caracteres).");
    expect(issueRequests).toHaveLength(1);

    await user.type(within(dialog).getByRole("textbox", { name: "Justificativa clínica" }), justification);
    await user.click(confirm);

    await screen.findByText("Documento emitido com sucesso e disponível em PDF.");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(issueRequests).toHaveLength(2);
    expect(issueRequests[1]).toMatchObject({
      documentType: "PRESCRIPTION",
      items: [{ medication: "Amoxicilina 500 mg" }],
      safetyOverride: { acknowledgedAlertIds: [criticalAlert.id], justification },
    });
  });
});
