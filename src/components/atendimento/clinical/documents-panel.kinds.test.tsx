import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderInClinic } from "@/test/render-in-clinic";
import { DocumentsPanel } from "./documents-panel";

// The non-prescription documents of the Documentos tab: each kind's own fields reach the API.

const ENCOUNTER_ID = "0193a1b2-0000-7000-8000-000000000001";
const PATIENT_ID = "0193a1b2-0000-7000-8000-000000000002";
const ISSUED_MESSAGE = "Documento emitido com sucesso e disponível em PDF.";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** Records every `POST /api/v1/documents` body and answers it as issued. */
function fakeIssuingApi(): { readonly posted: () => readonly Record<string, unknown>[] } {
  const bodies: Record<string, unknown>[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      if (String(input) === "/api/v1/documents" && init?.method === "POST") {
        const body: unknown = typeof init.body === "string" ? JSON.parse(init.body) : null;
        if (typeof body === "object" && body !== null) {
          bodies.push(Object.fromEntries(Object.entries(body)));
        }
        return jsonResponse({ data: { id: "doc-1" } }, 201);
      }
      if (String(input) === `/api/v1/patients/${PATIENT_ID}/allergies`) {
        return jsonResponse({ data: [], patientReported: [] });
      }
      return jsonResponse({ data: [] });
    }),
  );
  return { posted: () => bodies };
}

function renderPanel(primaryCid10Code: string | null = null): void {
  renderInClinic(
    <DocumentsPanel
      encounterId={ENCOUNTER_ID}
      patientId={PATIENT_ID}
      primaryCid10Code={primaryCid10Code}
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

async function chooseDocument(label: string): Promise<void> {
  await screen.findByText("Emitidos neste atendimento (0)");
  await userEvent.selectOptions(screen.getByRole("combobox", { name: "Tipo de documento" }), label);
}

async function issue(message = ISSUED_MESSAGE): Promise<void> {
  await userEvent.click(screen.getByRole("button", { name: "Emitir documento (PDF)" }));
  await screen.findByText(message);
}

describe("DocumentsPanel document kinds", () => {
  it("issues an atestado de acompanhamento with the companion, the times and the authorized CID-10", async () => {
    const user = userEvent.setup();
    const api = fakeIssuingApi();
    renderPanel("J06.9");
    await chooseDocument("Atestado Médico");

    await user.selectOptions(
      screen.getByRole("combobox", {
        name: "Tipo de atestado / declaração (CFM Res. 2.381/2024)",
      }),
      "Atestado de Acompanhamento",
    );
    expect(screen.getByRole("textbox", { name: "Título no cabeçalho" })).toHaveProperty(
      "value",
      "Atestado de Acompanhamento",
    );
    await user.type(screen.getByRole("textbox", { name: "Data de início" }), "10122026");
    await user.clear(screen.getByRole("spinbutton", { name: "Dias de afastamento" }));
    await user.type(screen.getByRole("spinbutton", { name: "Dias de afastamento" }), "3");
    await user.type(screen.getByRole("textbox", { name: "Data do atendimento" }), "10122026");
    await user.type(screen.getByRole("textbox", { name: "Horário de início" }), "0800");
    await user.type(screen.getByRole("textbox", { name: "Horário de fim" }), "0930");
    await user.type(screen.getByRole("textbox", { name: "Nome do acompanhante" }), "Ana Souza");
    await user.type(screen.getByRole("textbox", { name: "CPF do acompanhante" }), "123.456.789-09");
    await user.type(screen.getByRole("textbox", { name: "Finalidade" }), "Trabalho");
    await user.click(screen.getByRole("checkbox", { name: /^Incluir CID-10/ }));
    expect(screen.getByRole("textbox", { name: "Código CID-10" })).toHaveProperty("value", "J06.9");
    await user.type(
      screen.getByRole("textbox", { name: "Texto do atestado (obrigatório)" }),
      "Acompanhou o paciente.",
    );
    await issue();

    expect(api.posted()).toEqual([
      expect.objectContaining({
        documentType: "MEDICAL_CERTIFICATE",
        title: "Atestado de Acompanhamento",
        body: "Acompanhou o paciente.",
        certificateKind: "ACOMPANHAMENTO",
        daysOff: 3,
        startDate: "2026-12-10",
        attendanceDate: "2026-12-10",
        startTime: "08:00",
        endTime: "09:30",
        companionName: "Ana Souza",
        companionCpf: "123.456.789-09",
        purpose: "Trabalho",
        includeCid10: true,
        cid10Code: "J06.9",
      }),
    ]);
  });

  it("issues a pedido de exames with the list the doctor kept, the pending entry included", async () => {
    const user = userEvent.setup();
    const api = fakeIssuingApi();
    renderPanel();
    await chooseDocument("Solicitação de Exames");

    const search = screen.getByRole("combobox", { name: "Buscar exame no catálogo" });
    await user.type(search, "Exame A");
    await user.click(screen.getByRole("button", { name: "Adicionar exame" }));
    await user.type(search, "Exame B");
    await user.click(screen.getByRole("button", { name: "Adicionar exame" }));
    screen.getByRole("group", { name: "Exames solicitados (2)" });
    await user.click(screen.getByRole("button", { name: "Remover Exame A" }));
    await user.type(search, "Exame C");
    await issue("Solicitação emitida e exames adicionados à aba Exames para acompanhamento.");

    expect(api.posted()).toEqual([
      expect.objectContaining({ documentType: "EXAM_REQUEST", exams: ["Exame B", "Exame C"] }),
    ]);
  });

  it("issues an encaminhamento with its destination", async () => {
    const user = userEvent.setup();
    const api = fakeIssuingApi();
    renderPanel();
    await chooseDocument("Encaminhamento");

    await user.type(
      screen.getByRole("textbox", { name: "Especialidade de destino" }),
      "Cardiologia",
    );
    await user.type(
      screen.getByRole("textbox", { name: "Local ou profissional de destino" }),
      "Ambulatório",
    );
    await user.type(
      screen.getByRole("textbox", { name: "Justificativa clínica (obrigatória)" }),
      "Sopro cardíaco.",
    );
    await issue();

    expect(api.posted()).toEqual([
      expect.objectContaining({
        documentType: "REFERRAL",
        targetSpecialty: "Cardiologia",
        destination: "Ambulatório",
        body: "Sopro cardíaco.",
      }),
    ]);
  });

  it("issues a laudo de ultrassonografia from its structured findings without a body", async () => {
    const user = userEvent.setup();
    const api = fakeIssuingApi();
    renderPanel();
    await chooseDocument("Laudo de Ultrassonografia");

    await user.type(
      screen.getByRole("textbox", { name: "Exame realizado" }),
      "Ultrassonografia de abdome total",
    );
    await user.type(screen.getByRole("textbox", { name: "Novo achado" }), "Fígado normal{Enter}");
    await user.type(screen.getByRole("textbox", { name: "Novo achado" }), "Baço normal");
    await user.click(screen.getByRole("button", { name: "Adicionar achado" }));
    screen.getByRole("group", { name: "Achados estruturados (2)" });
    await user.type(
      screen.getByRole("textbox", { name: "Impressão diagnóstica / conclusão" }),
      "Exame normal.",
    );
    await issue();

    expect(api.posted()).toEqual([
      expect.objectContaining({
        documentType: "ULTRASOUND_REPORT",
        body: "",
        examTitle: "Ultrassonografia de abdome total",
        findings: ["Fígado normal", "Baço normal"],
        impression: "Exame normal.",
      }),
    ]);
  });
});
