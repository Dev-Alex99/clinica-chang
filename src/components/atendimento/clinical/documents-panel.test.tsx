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

  describe("Portaria SVS/MS nº 344/1998", () => {
    const SERTRALINE = "Cloridrato de Sertralina 50 mg (comprimido)";
    const DIPYRONE = "Dipirona Sódica 500 mg (comprimido)";
    const CLONAZEPAM = "Clonazepam 0,5 mg (comprimido)";

    interface RecordedRequest {
      readonly url: string;
      readonly body: unknown;
    }

    /** Fakes the API: `POST /api/v1/documents` answers from `issueResponses` in order. */
    function fakeIssuingApi(issueResponses: readonly Response[]): RecordedRequest[] {
      const requests: RecordedRequest[] = [];
      let issued = 0;
      vi.stubGlobal(
        "fetch",
        vi.fn<typeof fetch>(async (input, init) => {
          const url = String(input);
          if (url === `/api/v1/patients/${PATIENT_ID}/allergies`) {
            return jsonResponse({ data: [], patientReported: [] });
          }
          if (init?.method !== "POST") {
            return jsonResponse({ data: [] });
          }
          const body: unknown = JSON.parse(String(init.body));
          requests.push({ url, body });
          if (url === "/api/v1/documents") {
            const response = issueResponses[issued];
            issued += 1;
            return response ?? jsonResponse({ data: serverPrescription() }, 201);
          }
          return jsonResponse({ data: { id: "0193a1b2-0000-7000-8000-000000000099" } }, 201);
        }),
      );
      return requests;
    }

    async function addMedication(user: ReturnType<typeof userEvent.setup>, medication: string): Promise<void> {
      const input = screen.getByRole("combobox", { name: "Buscar medicamento no catálogo" });
      await user.clear(input);
      await user.type(input, medication);
      await user.click(screen.getByRole("button", { name: "+ Adicionar Medicamento" }));
    }

    function documentRequests(requests: readonly RecordedRequest[]): unknown[] {
      return requests.filter((request) => request.url === "/api/v1/documents").map((request) => request.body);
    }

    it("explains a blocked controlled medication and registers it in the patient's list from the message", async () => {
      const user = userEvent.setup();
      const message =
        "Clonazepam 0,5 mg (comprimido) pertence à lista B1 da Portaria SVS/MS nº 344/1998 e exige Notificação de Receita B, em talonário numerado fornecido pela Vigilância Sanitária. O sistema não pode emitir esta receita. Preencha a notificação no talonário e registre o medicamento na lista de medicações do paciente.";
      const requests = fakeIssuingApi([
        jsonResponse(
          {
            error: {
              code: "CONTROLLED_PRESCRIPTION_FORM_REQUIRED",
              message,
              blockedItems: [
                { itemIndex: 0, medication: CLONAZEPAM, list: "B1", requiredForm: "NOTIFICACAO_RECEITA_B" },
              ],
            },
          },
          422,
        ),
      ]);

      renderPanel();
      await addMedication(user, CLONAZEPAM);
      await user.click(screen.getByRole("button", { name: "Emitir Documento (PDF)" }));

      const alert = await screen.findByRole("alert", { name: "Receita bloqueada pela Portaria 344" });
      within(alert).getByText(message);
      await user.click(within(alert).getByRole("button", { name: "Registrar medicação prescrita em talonário" }));

      await within(alert).findByText("Medicação registrada na lista de medicações do paciente.");
      expect(requests.at(-1)).toEqual({
        url: `/api/v1/patients/${PATIENT_ID}/medications`,
        body: {
          medicationName: CLONAZEPAM,
          isContinuous: true,
          notes: "Prescrito em Notificação de Receita B (talonário físico)",
        },
      });
    });

    it("splits a controlled item from the others in one click and issues each prescription in turn", async () => {
      const user = userEvent.setup();
      const requests = fakeIssuingApi([
        jsonResponse(
          {
            error: {
              code: "PRESCRIPTION_CATEGORY_MIXED",
              message:
                "Medicamentos de controle especial não podem ser emitidos na mesma receita que outros medicamentos. Separe em receitas distintas.",
              groups: [
                { category: "CONTROLLED_SPECIAL", itemIndexes: [0] },
                { category: "SIMPLE", itemIndexes: [1] },
              ],
            },
          },
          422,
        ),
      ]);

      renderPanel();
      await addMedication(user, SERTRALINE);
      await addMedication(user, DIPYRONE);
      await user.click(screen.getByRole("button", { name: "Emitir Documento (PDF)" }));
      await user.click(await screen.findByRole("button", { name: "Separar em receitas distintas" }));
      await user.click(screen.getByRole("button", { name: "Emitir Documento (PDF)" }));
      await screen.findByText(/Próxima receita separada carregada/);
      await user.click(screen.getByRole("button", { name: "Emitir Documento (PDF)" }));
      await screen.findByText("Documento emitido com sucesso e disponível em PDF.");

      const issued = documentRequests(requests);
      expect(issued).toHaveLength(3);
      expect(issued[1]).toMatchObject({
        prescriptionCategory: "CONTROLLED_SPECIAL",
        items: [{ medication: SERTRALINE }],
      });
      expect(issued[2]).toMatchObject({ prescriptionCategory: "SIMPLE", items: [{ medication: DIPYRONE }] });
    });

    it("warns about a medication outside the catalog, but not about a catalog entry", async () => {
      const user = userEvent.setup();
      fakeIssuingApi([]);
      const warning =
        "Medicamento fora do catálogo: verifique se é sujeito a controle especial (Portaria 344/98).";

      renderPanel();
      await addMedication(user, DIPYRONE);
      expect(screen.queryByText(warning, { exact: false })).toBeNull();

      await addMedication(user, "Rivotril 2 mg");
      screen.getByText(warning, { exact: false });
    });
  });
});
