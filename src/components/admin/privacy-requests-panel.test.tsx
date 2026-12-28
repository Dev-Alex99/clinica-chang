import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PrivacyRequestsPanel } from "./privacy-requests-panel";
import type { DataSubjectRequestDto } from "./privacy-request-dtos";

const PATIENT_A = "0193a1b2-0000-7000-8000-0000000000a1";
const PATIENT_B = "0193a1b2-0000-7000-8000-0000000000b2";
const REQ_1 = "0193a1b2-0000-7000-8000-000000000101";
const REQ_2 = "0193a1b2-0000-7000-8000-000000000102";

const INITIAL_REQUESTS: DataSubjectRequestDto[] = [
  {
    id: REQ_1,
    patientId: PATIENT_A,
    patientFullName: "Maria Oliveira",
    patientSocialName: null,
    patientCpf: "12345678901",
    rightType: "CONFIRMATION_ACCESS",
    status: "OPEN",
    requestedAt: "2026-12-01T12:00:00.000Z",
    dueAt: "2026-12-16T12:00:00.000Z",
    identityVerifiedAt: null,
    identityVerificationMethod: null,
    requestNotes: "Solicitou declaração completa.",
    responseSummary: null,
    respondedAt: null,
    createdByUserId: "u-admin",
    createdByName: "Ana Admin",
    handledByUserId: null,
    handledByName: null,
    updatedAt: "2026-12-01T12:00:00.000Z",
    isOverdue: true,
    isDueSoon: false,
    daysRemaining: -12,
  },
];

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("PrivacyRequestsPanel", () => {
  let requestsStore: DataSubjectRequestDto[];
  let recordedCalls: { method: string; url: string; body?: unknown }[];

  beforeEach(() => {
    requestsStore = INITIAL_REQUESTS.map((r) => ({ ...r }));
    recordedCalls = [];

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = init?.method ?? "GET";
        const body =
          typeof init?.body === "string" ? (JSON.parse(init.body) as unknown) : undefined;
        recordedCalls.push({ method, url, body });

        if (method === "GET" && url.startsWith("/api/v1/admin/privacy-requests")) {
          const parsed = new URL(url, "http://localhost");
          const status = parsed.searchParams.get("status");
          const overdue = parsed.searchParams.get("overdue");
          let filtered = requestsStore;
          if (status) filtered = filtered.filter((r) => r.status === status);
          if (overdue === "true") filtered = filtered.filter((r) => r.isOverdue);
          return jsonResponse({
            data: filtered,
            summary: {
              openCount: requestsStore.filter((r) => r.status === "OPEN").length,
              inProgressCount: requestsStore.filter((r) => r.status === "IN_PROGRESS").length,
              overdueCount: requestsStore.filter((r) => r.isOverdue).length,
            },
            pagination: { total: filtered.length, limit: 50, offset: 0 },
          });
        }

        if (method === "GET" && url.startsWith("/api/v1/patients")) {
          return jsonResponse({
            data: [
              {
                id: PATIENT_B,
                fullName: "Carlos Silva",
                socialName: null,
                cpf: "98765432100",
              },
            ],
          });
        }

        if (method === "POST" && url === "/api/v1/admin/privacy-requests") {
          const created: DataSubjectRequestDto = {
            id: REQ_2,
            patientId: PATIENT_B,
            patientFullName: "Carlos Silva",
            patientSocialName: null,
            patientCpf: "98765432100",
            rightType: "PORTABILITY",
            status: "OPEN",
            requestedAt: "2026-12-28T15:00:00.000Z",
            dueAt: "2027-01-12T15:00:00.000Z",
            identityVerifiedAt: null,
            identityVerificationMethod: null,
            requestNotes: "Portabilidade",
            responseSummary: null,
            respondedAt: null,
            createdByUserId: "u-admin",
            createdByName: "Ana Admin",
            handledByUserId: null,
            handledByName: null,
            updatedAt: "2026-12-28T15:00:00.000Z",
            isOverdue: false,
            isDueSoon: false,
            daysRemaining: 15,
          };
          requestsStore = [created, ...requestsStore];
          return jsonResponse({ data: created }, 201);
        }

        if (method === "PATCH" && url === `/api/v1/admin/privacy-requests/${REQ_1}`) {
          const updated: DataSubjectRequestDto = {
            ...INITIAL_REQUESTS[0]!,
            status: "FULFILLED",
            identityVerifiedAt: "2026-12-28T15:30:00.000Z",
            identityVerificationMethod: "RG presencial",
            responseSummary: "Declaração entregue.",
            respondedAt: "2026-12-28T15:30:00.000Z",
            handledByUserId: "u-admin",
            handledByName: "Ana Admin",
            isOverdue: false,
            daysRemaining: 0,
          };
          requestsStore = requestsStore.map((r) => (r.id === REQ_1 ? updated : r));
          return jsonResponse({ data: updated }, 200);
        }

        return jsonResponse({ error: { code: "NOT_FOUND", message: "Não encontrado." } }, 404);
      }),
    );
  });

  it("renders requests with overdue badge and Art. 19 II PDF download link", async () => {
    render(<PrivacyRequestsPanel />);

    expect(await screen.findByText("Maria Oliveira")).toBeTruthy();
    expect(screen.getByText("Vencida")).toBeTruthy();
    expect(screen.getByText("Pendente")).toBeTruthy();

    const downloadLink = screen.getByRole("link", {
      name: "Baixar declaração Art. 19 II de Maria Oliveira",
    });
    expect(downloadLink.getAttribute("href")).toBe(
      `/api/v1/patients/${PATIENT_A}/privacy-declaration`,
    );
  });

  it("registers a new request through the modal with patient search", async () => {
    const user = userEvent.setup();
    render(<PrivacyRequestsPanel />);
    await screen.findByText("Maria Oliveira");

    await user.click(screen.getByRole("button", { name: "Registrar solicitação" }));
    const dialog = screen.getByRole("dialog");

    await user.type(within(dialog).getByLabelText(/Paciente titular/i), "Carlos");
    const patientOption = await within(dialog).findByRole("button", { name: /Carlos Silva/i });
    await user.click(patientOption);

    await user.selectOptions(within(dialog).getByLabelText(/Direito solicitado/i), "PORTABILITY");
    await user.type(within(dialog).getByLabelText(/Resumo administrativo/i), "Portabilidade");
    await user.click(within(dialog).getByRole("button", { name: "Registrar solicitação" }));

    expect(await screen.findByText("Carlos Silva")).toBeTruthy();
    expect(
      recordedCalls.some(
        (call) => call.method === "POST" && call.url === "/api/v1/admin/privacy-requests",
      ),
    ).toBe(true);
  });

  it("verifies identity and fulfills a request from the handle dialog", async () => {
    const user = userEvent.setup();
    render(<PrivacyRequestsPanel />);
    await screen.findByText("Maria Oliveira");

    await user.click(screen.getByRole("button", { name: "Tratar" }));
    const dialog = screen.getByRole("dialog");

    await user.click(
      within(dialog).getByRole("checkbox", {
        name: /Identidade do titular ou representante legal verificada/i,
      }),
    );
    await user.type(within(dialog).getByLabelText(/Método de verificação/i), "RG presencial");
    await user.selectOptions(within(dialog).getByLabelText(/Status da solicitação/i), "FULFILLED");
    await user.type(within(dialog).getByLabelText(/Resumo da resposta/i), "Declaração entregue.");
    await user.click(within(dialog).getByRole("button", { name: "Salvar atualização" }));

    expect(await screen.findByText("Atendida")).toBeTruthy();
    expect(
      recordedCalls.some(
        (call) => call.method === "PATCH" && call.url === `/api/v1/admin/privacy-requests/${REQ_1}`,
      ),
    ).toBe(true);
  });
});
