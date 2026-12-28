import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  CRITICAL_VALUES_ACKNOWLEDGMENT_MESSAGE_PT_BR,
  CRITICAL_VALUES_CONFIRM_LABEL_PT_BR,
  CRITICAL_VALUES_NOT_ACKNOWLEDGED,
} from "@/lib/clinical/lab-critical-values";
import type { ExamOrderDto } from "./exam-results/exam-order-dto";
import { ExamsPanel } from "./exams-panel";

const PATIENT_ID = "0193a1b2-0000-7000-8000-0000000000a1";
const ENCOUNTER_ID = "0193a1b2-0000-7000-8000-0000000000b1";
const ORDER_ID = "0193a1b2-0000-7000-8000-0000000000c1";

function makeOrder(overrides: Partial<ExamOrderDto> = {}): ExamOrderDto {
  return {
    id: ORDER_ID,
    patientId: PATIENT_ID,
    encounterId: ENCOUNTER_ID,
    sourceDocumentId: null,
    requestedByProfessionalId: "0193a1b2-0000-7000-8000-0000000000d1",
    requestedByProfessionalName: "Dr. Carlos Chang",
    examName: "Potássio Sérico",
    examCategory: "Laboratorial",
    clinicalIndication: "Avaliação eletrolítica",
    status: "RESULT_RECEIVED",
    resultSummary: null,
    resultClassification: null,
    resultDate: "2026-12-28",
    resultAttachmentId: null,
    resultAttachment: null,
    externalRequest: false,
    hasCriticalValues: false,
    reviewedAt: null,
    createdAt: "2026-12-28T12:00:00.000Z",
    updatedAt: "2026-12-28T12:00:00.000Z",
    ...overrides,
  };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function fakeExamsApi(
  initial: readonly ExamOrderDto[],
  options: { readonly criticalOrderIds?: readonly string[] } = {},
): { readonly patchBodies: unknown[] } {
  let orders = [...initial];
  const patchBodies: unknown[] = [];
  const criticalIds = new Set([
    ...(options.criticalOrderIds ?? []),
    ...initial.filter((order) => order.hasCriticalValues).map((order) => order.id),
  ]);

  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      if (url === `/api/v1/exam-orders?patientId=${PATIENT_ID}` && method === "GET") {
        return json({ data: orders });
      }
      if (url === `/api/v1/exam-orders/${ORDER_ID}` && method === "PATCH") {
        const body: unknown = JSON.parse(String(init?.body));
        patchBodies.push(body);
        const acknowledged =
          typeof body === "object" &&
          body !== null &&
          "acknowledgeCriticalValues" in body &&
          body.acknowledgeCriticalValues === true;
        if (criticalIds.has(ORDER_ID) && !acknowledged) {
          return json(
            {
              error: {
                code: CRITICAL_VALUES_NOT_ACKNOWLEDGED,
                message: CRITICAL_VALUES_ACKNOWLEDGMENT_MESSAGE_PT_BR,
              },
            },
            422,
          );
        }
        orders = orders.map((order) =>
          order.id === ORDER_ID
            ? {
                ...order,
                status: "REVIEWED",
                reviewedAt: "2026-12-28T15:00:00.000Z",
              }
            : order,
        );
        return json({ data: orders[0] });
      }
      return json({ error: { code: "NOT_FOUND", message: "Não encontrado." } }, 404);
    }),
  );

  return { patchBodies };
}

describe("ExamsPanel critical value acknowledgment (T-LAB-6)", () => {
  it("saves a non-critical result review directly without confirmation dialog", async () => {
    const api = fakeExamsApi([makeOrder({ hasCriticalValues: false })]);
    const user = userEvent.setup();

    render(<ExamsPanel patientId={PATIENT_ID} encounterId={ENCOUNTER_ID} />);
    await user.click(await screen.findByRole("button", { name: "Lançar Resultado" }));
    await user.click(screen.getByRole("button", { name: "Salvar Resultado" }));

    await screen.findByText("Histórico Revisado (1)");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(api.patchBodies).toEqual([
      expect.objectContaining({
        status: "REVIEWED",
      }),
    ]);
    expect(api.patchBodies[0]).not.toHaveProperty("acknowledgeCriticalValues");
  });

  it("requires explicit confirmation before saving a result with critical values", async () => {
    const api = fakeExamsApi([makeOrder({ hasCriticalValues: true })]);
    const user = userEvent.setup();

    render(<ExamsPanel patientId={PATIENT_ID} encounterId={ENCOUNTER_ID} />);
    await screen.findByText("Crítico");

    await user.click(screen.getByRole("button", { name: "Lançar Resultado" }));
    await user.click(screen.getByRole("button", { name: "Salvar Resultado" }));

    // Cancelling closes the dialog, sends no PATCH and keeps the review form open.
    const cancelDialog = screen.getByRole("dialog", {
      name: "Confirmar ciência de valor crítico",
    });
    await user.click(within(cancelDialog).getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(api.patchBodies).toHaveLength(0);
    screen.getByRole("button", { name: "Salvar Resultado" });

    // Confirming "Tomei ciência do valor crítico" sends PATCH with acknowledgeCriticalValues: true.
    await user.click(screen.getByRole("button", { name: "Salvar Resultado" }));
    const confirmDialog = screen.getByRole("dialog", {
      name: "Confirmar ciência de valor crítico",
    });
    await user.click(
      within(confirmDialog).getByRole("button", { name: CRITICAL_VALUES_CONFIRM_LABEL_PT_BR }),
    );

    await screen.findByText("Histórico Revisado (1)");
    expect(api.patchBodies).toEqual([
      expect.objectContaining({
        status: "REVIEWED",
        acknowledgeCriticalValues: true,
      }),
    ]);
  });

  it("opens the confirmation dialog and retries with acknowledgment on a 422 race response", async () => {
    const api = fakeExamsApi([makeOrder({ hasCriticalValues: false })], {
      criticalOrderIds: [ORDER_ID],
    });
    const user = userEvent.setup();

    render(<ExamsPanel patientId={PATIENT_ID} encounterId={ENCOUNTER_ID} />);
    await user.click(await screen.findByRole("button", { name: "Lançar Resultado" }));
    await user.click(screen.getByRole("button", { name: "Salvar Resultado" }));

    const dialog = await screen.findByRole("dialog", {
      name: "Confirmar ciência de valor crítico",
    });
    await user.click(
      within(dialog).getByRole("button", { name: CRITICAL_VALUES_CONFIRM_LABEL_PT_BR }),
    );

    await screen.findByText("Histórico Revisado (1)");
    expect(api.patchBodies).toHaveLength(2);
    expect(api.patchBodies[0]).not.toHaveProperty("acknowledgeCriticalValues");
    expect(api.patchBodies[1]).toMatchObject({
      status: "REVIEWED",
      acknowledgeCriticalValues: true,
    });
  });
});
