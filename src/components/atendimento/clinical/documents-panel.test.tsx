import { render, screen } from "@testing-library/react";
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

/** Answers the encounter's document list with `documentsBody`; every other call gets `[]`. */
function fakeDocumentsApi(documentsBody: unknown): void {
  const fetchMock = vi.fn<typeof fetch>(async (input) => {
    if (String(input) === ENCOUNTER_DOCUMENTS_URL) {
      return jsonResponse(documentsBody);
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
});
