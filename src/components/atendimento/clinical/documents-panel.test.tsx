import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderInClinic } from "@/test/render-in-clinic";
import { flushUnsavedWork, hasUnsavedWork } from "@/lib/client/unsaved-changes";
import { DocumentsPanel } from "./documents-panel";

const ENCOUNTER_ID = "0193a1b2-0000-7000-8000-000000000001";
const PATIENT_ID = "0193a1b2-0000-7000-8000-000000000002";
const PROFESSIONAL_ID = "0193a1b2-0000-7000-8000-000000000003";

const ENCOUNTER_DOCUMENTS_URL = `/api/v1/documents?encounterId=${ENCOUNTER_ID}`;
const PRESCRIPTIONS_URL = "/api/v1/documents/prescriptions";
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

describe("DocumentsPanel", () => {
  it("lists the documents issued in the encounter", async () => {
    fakeDocumentsApi({ data: [serverPrescription()] });

    renderPanel();

    await screen.findByText("Emitidos neste atendimento (1)");
    screen.getByText(/RX-7Q2M-9K4D/);
  });

  it("shows the pt-BR error and lists nothing when the document list is malformed", async () => {
    fakeDocumentsApi({
      data: [serverPrescription(), { ...serverPrescription(), documentType: "RECEITA_AZUL" }],
    });

    renderPanel();

    await screen.findByText(UNEXPECTED_RESPONSE);
    screen.getByText("Emitidos neste atendimento (0)");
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
      messagePt:
        'Paciente com alergia a "Penicilina". "Amoxicilina 500 mg" pertence à mesma classe.',
    };
    const justification = "Teste de provocação negativo; benefício supera o risco.";
    const issueRequests: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (input, init) => {
        if (String(input) === `/api/v1/patients/${PATIENT_ID}/allergies`) {
          return jsonResponse({ data: [], patientReported: [] });
        }
        if (String(input) !== PRESCRIPTIONS_URL || init?.method !== "POST") {
          return jsonResponse({ data: [] });
        }
        const requestBody: unknown = JSON.parse(String(init.body));
        issueRequests.push(requestBody);
        if (issueRequests.length === 1) {
          return jsonResponse(
            {
              error: {
                code: "PRESCRIPTION_SAFETY_ACK_REQUIRED",
                message:
                  "Há alertas críticos de segurança nesta receita. Revise e justifique para emitir.",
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
    await user.click(screen.getByRole("button", { name: "Adicionar medicamento" }));
    await user.click(screen.getByRole("button", { name: "Emitir documento (PDF)" }));

    const dialog = await screen.findByRole("dialog", { name: "Alertas críticos de segurança" });
    within(dialog).getByText(criticalAlert.titlePt);
    const confirm = within(dialog).getByRole("button", { name: "Emitir com justificativa" });

    await user.click(confirm);
    within(dialog).getByText("Informe a justificativa clínica (mínimo de 10 caracteres).");
    expect(issueRequests).toHaveLength(1);

    await user.type(
      within(dialog).getByRole("textbox", { name: "Justificativa clínica" }),
      justification,
    );
    await user.click(confirm);

    await screen.findByText("Documento emitido com sucesso e disponível em PDF.");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(issueRequests).toHaveLength(2);
    expect(issueRequests[1]).toMatchObject({
      encounterId: ENCOUNTER_ID,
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

    /** Fakes the API: `POST /api/v1/documents/prescriptions` answers from `issueResponses` in order. */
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
          if (url === PRESCRIPTIONS_URL) {
            const response = issueResponses[issued];
            issued += 1;
            return response ?? jsonResponse({ data: serverPrescription() }, 201);
          }
          return jsonResponse({ data: { id: "0193a1b2-0000-7000-8000-000000000099" } }, 201);
        }),
      );
      return requests;
    }

    async function addMedication(
      user: ReturnType<typeof userEvent.setup>,
      medication: string,
    ): Promise<void> {
      const input = screen.getByRole("combobox", { name: "Buscar medicamento no catálogo" });
      await user.clear(input);
      await user.type(input, medication);
      await user.click(screen.getByRole("button", { name: "Adicionar medicamento" }));
    }

    function idempotencyKeyOf(body: unknown): unknown {
      return typeof body === "object" && body !== null && "idempotencyKey" in body
        ? body.idempotencyKey
        : undefined;
    }

    function documentRequests(requests: readonly RecordedRequest[]): unknown[] {
      return requests
        .filter((request) => request.url === PRESCRIPTIONS_URL)
        .map((request) => request.body);
    }

    it("explains a blocked controlled medication in line and registers it in the patient's list instead of issuing it", async () => {
      const user = userEvent.setup();
      const message =
        "Clonazepam 0,5 mg (comprimido) pertence à lista B1 da Portaria SVS/MS nº 344/1998 e exige Notificação de Receita B, em talonário numerado fornecido pela Vigilância Sanitária. O sistema não pode emitir esta receita. Preencha a notificação no talonário e registre o medicamento na lista de medicações do paciente.";
      const requests = fakeIssuingApi([]);

      renderPanel();
      await addMedication(user, CLONAZEPAM);
      const alert = screen.getByRole("region", { name: "Receita bloqueada pela Portaria 344" });
      within(alert).getByText(message);
      await user.click(screen.getByRole("button", { name: "Emitir documento (PDF)" }));
      await screen.findByText(
        "Há medicamentos que exigem talonário próprio. Registre-os e retire-os da receita para emitir.",
      );
      expect(documentRequests(requests)).toEqual([]);

      await user.click(
        within(alert).getByRole("button", { name: "Registrar medicação prescrita em talonário" }),
      );

      await screen.findByText("Medicação registrada na lista de medicações do paciente.");
      expect(requests.at(-1)).toEqual({
        url: `/api/v1/patients/${PATIENT_ID}/medications`,
        body: {
          medicationName: CLONAZEPAM,
          isContinuous: true,
          notes: "Prescrito em Notificação de Receita B (talonário físico)",
        },
      });
      screen.getByText("Medicamentos (0)");
    });

    it("issues a controlled item and a simple one as two prescriptions with one click", async () => {
      const user = userEvent.setup();
      const requests = fakeIssuingApi([]);

      renderPanel();
      await addMedication(user, SERTRALINE);
      await addMedication(user, DIPYRONE);
      screen.getByText("Serão emitidas 2 receitas: Simples (1 item) · Controle Especial (1 item)");
      await user.click(screen.getByRole("button", { name: "Emitir receitas" }));

      await screen.findByText("2 receitas emitidas e disponíveis em PDF.");
      const issued = documentRequests(requests);
      expect(issued).toHaveLength(1);
      expect(issued[0]).toMatchObject({
        items: [{ medication: SERTRALINE }, { medication: DIPYRONE }],
      });
    });

    it("sends one request while a Ctrl+Enter issuance is pending, keyed so a retry never reissues (review I1)", async () => {
      const user = userEvent.setup();
      const requests: RecordedRequest[] = [];
      const pending: Array<(response: Response) => void> = [];
      vi.stubGlobal(
        "fetch",
        vi.fn<typeof fetch>(async (input, init) => {
          const url = String(input);
          if (url === `/api/v1/patients/${PATIENT_ID}/allergies`) {
            return jsonResponse({ data: [], patientReported: [] });
          }
          if (url !== PRESCRIPTIONS_URL || init?.method !== "POST") {
            return jsonResponse({ data: [] });
          }
          requests.push({ url, body: JSON.parse(String(init.body)) });
          // The PDF is still rendering: the response arrives when the test releases it.
          return new Promise<Response>((resolve) => pending.push(resolve));
        }),
      );

      renderPanel();
      await addMedication(user, SERTRALINE);
      const search = screen.getByRole("combobox", { name: "Buscar medicamento no catálogo" });
      await user.click(search);
      await user.keyboard("{Control>}{Enter}{Enter}{Enter}{/Control}");
      await vi.waitFor(() => expect(pending).toHaveLength(1));
      await user.keyboard("{Control>}{Enter}{/Control}");

      expect(documentRequests(requests)).toHaveLength(1);
      const firstKey = idempotencyKeyOf(requests[0]?.body);
      expect(firstKey).toMatch(/^[0-9a-f-]{36}$/);
      pending[0]?.(jsonResponse({ data: [serverPrescription()] }, 201));
      await screen.findByText("Documento emitido com sucesso e disponível em PDF.");

      await addMedication(user, DIPYRONE);
      await user.click(screen.getByRole("button", { name: "Emitir documento (PDF)" }));
      await vi.waitFor(() => expect(pending).toHaveLength(2));
      const secondKey = idempotencyKeyOf(requests[1]?.body);
      expect(secondKey).toMatch(/^[0-9a-f-]{36}$/);
      expect(secondKey).not.toBe(firstKey);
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

const PRESCRIPTION_TEMPLATES_URL = "/api/v1/templates?category=PRESCRIPTION";

function favoriteTemplate() {
  return {
    id: "0193a1b2-0000-7000-8000-000000000020",
    professionalId: PROFESSIONAL_ID,
    category: "PRESCRIPTION",
    scope: "PERSONAL",
    title: "Rinite Alérgica Padrão",
    trigger: null,
    compatible: true,
    isOwn: true,
    canEdit: true,
    content: {
      title: "Receituário Médico",
      body: "Lavagem nasal com soro fisiológico.",
      items: [{ medication: "Budesonida 50mcg spray nasal" }],
    },
    createdAt: "2026-12-01T12:00:00.000Z",
    updatedAt: "2026-12-01T12:00:00.000Z",
  };
}

/** Serves one favorite template and records every DELETE the panel sends. */
function fakeTemplatesApi(): string[] {
  const deletions: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      if (init?.method === "DELETE") {
        deletions.push(url);
        return jsonResponse({ data: { id: favoriteTemplate().id } });
      }
      if (url === PRESCRIPTION_TEMPLATES_URL) {
        return jsonResponse({ data: [favoriteTemplate()] });
      }
      return jsonResponse({ data: [] });
    }),
  );
  return deletions;
}

/** Opens a favorite template's "Mais ações" menu and chooses `action`. */
async function chooseTemplateAction(title: string, action: string): Promise<void> {
  const user = userEvent.setup();
  await user.click(
    await screen.findByRole("button", { name: `Mais ações para o modelo ${title}` }),
  );
  await user.click(screen.getByRole("menuitem", { name: action, hidden: true }));
}

describe("DocumentsPanel favorite templates", () => {
  it("does not delete a favorite template when the doctor cancels the confirmation", async () => {
    const user = userEvent.setup();
    const deletions = fakeTemplatesApi();

    renderPanel();
    await chooseTemplateAction("Rinite Alérgica Padrão", "Excluir");
    const dialog = screen.getByRole("dialog", {
      name: 'Excluir o modelo "Rinite Alérgica Padrão"?',
    });
    within(dialog).getByText("Esta ação não pode ser desfeita.");
    await user.click(within(dialog).getByRole("button", { name: "Cancelar" }));

    expect(screen.queryByRole("dialog")).toBeNull();
    expect(deletions).toEqual([]);
    screen.getByRole("button", { name: "Mais ações para o modelo Rinite Alérgica Padrão" });
  });

  it("deletes the favorite template once the doctor confirms", async () => {
    const user = userEvent.setup();
    const deletions = fakeTemplatesApi();

    renderPanel();
    await chooseTemplateAction("Rinite Alérgica Padrão", "Excluir");
    const dialog = screen.getByRole("dialog", {
      name: 'Excluir o modelo "Rinite Alérgica Padrão"?',
    });
    await user.click(within(dialog).getByRole("button", { name: "Excluir" }));

    await screen.findByText('Modelo "Rinite Alérgica Padrão" removido.');
    expect(deletions).toEqual([`/api/v1/templates/${favoriteTemplate().id}`]);
  });
});

function dispatchBeforeUnload(): Event {
  const event = new Event("beforeunload", { cancelable: true });
  window.dispatchEvent(event);
  return event;
}

async function addMedication(name: string): Promise<void> {
  const user = userEvent.setup();
  await user.type(screen.getByRole("combobox", { name: "Buscar medicamento no catálogo" }), name);
  await user.click(screen.getByRole("button", { name: "Adicionar medicamento" }));
}

describe("DocumentsPanel unsaved work", () => {
  it("registers a half-written document as unsaved work that is never issued automatically", async () => {
    fakeDocumentsApi({ data: [] });

    renderPanel();
    await screen.findByText("Emitidos neste atendimento (0)");
    expect(hasUnsavedWork()).toBe(false);
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false);

    await addMedication("Loratadina 10 mg");

    expect(hasUnsavedWork()).toBe(true);
    expect(dispatchBeforeUnload().defaultPrevented).toBe(true);
    await expect(flushUnsavedWork()).resolves.toBe(false);
  });

  it("says in pt-BR what is missing when a prescription without items nor orientações is issued (QA F01)", async () => {
    const user = userEvent.setup();
    fakeDocumentsApi({ data: [] });

    renderPanel();
    await screen.findByText("Emitidos neste atendimento (0)");
    await user.click(screen.getByRole("button", { name: "Emitir documento (PDF)" }));

    const body = screen.getByRole("textbox", {
      name: "Orientações gerais (obrigatórias sem medicamentos)",
    });
    // Next to the field (and in the form's summary at the top).
    const errorId = body.getAttribute("aria-describedby") ?? "";
    expect(document.getElementById(errorId)?.textContent).toBe(
      "Adicione ao menos um medicamento ou escreva as orientações gerais.",
    );
    expect(body.getAttribute("aria-invalid")).toBe("true");
    await vi.waitFor(() => {
      expect(document.activeElement).toBe(body);
    });
    expect(body.closest("form")?.noValidate).toBe(true);
    const posts = vi.mocked(fetch).mock.calls.filter(([, init]) => init?.method === "POST");
    expect(posts).toEqual([]);
  });

  it("counts a typed body without structured items as unsaved work", async () => {
    const user = userEvent.setup();
    fakeDocumentsApi({ data: [] });

    renderPanel();
    await user.type(
      screen.getByRole("textbox", { name: "Orientações gerais (obrigatórias sem medicamentos)" }),
      "Repouso relativo.",
    );

    expect(hasUnsavedWork()).toBe(true);
  });

  it("stops counting as unsaved work once the document is issued", async () => {
    const user = userEvent.setup();
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (input, init) => {
        if (String(input) === PRESCRIPTIONS_URL && init?.method === "POST") {
          return jsonResponse({ data: serverPrescription() }, 201);
        }
        if (String(input) === `/api/v1/patients/${PATIENT_ID}/allergies`) {
          return jsonResponse({ data: [], patientReported: [] });
        }
        return jsonResponse({ data: [] });
      }),
    );

    renderPanel();
    await addMedication("Amoxicilina 500 mg");
    expect(hasUnsavedWork()).toBe(true);

    await user.click(screen.getByRole("button", { name: "Emitir documento (PDF)" }));

    await screen.findByText("Documento emitido com sucesso e disponível em PDF.");
    expect(hasUnsavedWork()).toBe(false);
    expect(dispatchBeforeUnload().defaultPrevented).toBe(false);
  });

  it("stops counting as unsaved work once the panel is closed", async () => {
    fakeDocumentsApi({ data: [] });

    const { unmount } = renderInClinic(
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
    await addMedication("Loratadina 10 mg");
    unmount();

    expect(hasUnsavedWork()).toBe(false);
  });
});
