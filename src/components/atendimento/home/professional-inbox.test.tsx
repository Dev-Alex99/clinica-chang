import { render, screen, within } from "@testing-library/react";
import Link from "next/link";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExamResultEntryDto } from "@/components/atendimento/clinical/exam-results/exam-result-entry-dto";
import {
  CRITICAL_VALUES_ACKNOWLEDGMENT_MESSAGE_PT_BR,
  CRITICAL_VALUES_CONFIRM_LABEL_PT_BR,
  CRITICAL_VALUES_NOT_ACKNOWLEDGED,
} from "@/lib/clinical/lab-critical-values";
import type { InboxItem } from "@/lib/home/inbox-items";
import { InboxCountBadge } from "./inbox-count-badge";
import { publishInboxTotal } from "./inbox-count-store";
import { ProfessionalInbox } from "./professional-inbox";

const EXAM_ORDER_ID = "0193a1b2-0000-7000-8000-0000000000e1";
const ENCOUNTER_ID = "0193a1b2-0000-7000-8000-0000000000e2";
const BLOCKED_CONSENT_ID = "0193a1b2-0000-7000-8000-0000000000e3";

const examResult: InboxItem = {
  kind: "EXAM_RESULT_TO_REVIEW",
  examOrderId: EXAM_ORDER_ID,
  patientId: "0193a1b2-0000-7000-8000-0000000000a1",
  patientDisplayName: "Maria da Silva",
  resultDate: "2026-12-09",
  abnormalValues: false,
  criticalValues: false,
};
const draft: InboxItem = {
  kind: "UNSIGNED_DRAFT",
  encounterId: ENCOUNTER_ID,
  patientId: "0193a1b2-0000-7000-8000-0000000000a2",
  patientDisplayName: "José Pereira",
  encounterDate: "2026-12-10T12:00:00.000Z",
};
const blockedConsent: InboxItem = {
  kind: "PENDING_CONSENT",
  consentTermId: BLOCKED_CONSENT_ID,
  patientId: "0193a1b2-0000-7000-8000-0000000000a3",
  patientDisplayName: "Ana Souza",
  createdAt: "2026-12-10T12:00:00.000Z",
  expiresAt: "2026-12-11T12:00:00.000Z",
  blocked: true,
};

/** The result table `GET /api/v1/exam-orders/[id]/result-values` answers for the hemograma. */
const RESULT_ENTRY: ExamResultEntryDto = {
  examOrder: {
    id: EXAM_ORDER_ID,
    examName: "Hemograma Completo",
    status: "RESULT_RECEIVED",
    externalRequest: false,
    resultDate: "2026-12-09",
  },
  panel: { code: "CBC", displayPt: "Hemograma completo" },
  panelCodes: ["HEMOGLOBIN", "HEMATOCRIT"],
  analytes: [
    {
      code: "HEMOGLOBIN",
      displayPt: "Hemoglobina",
      valueType: "QUANTITY",
      unit: "g/dL",
      decimals: 1,
      answers: null,
      defaultRange: { low: 12, high: 15.5, text: null },
      current: null,
    },
    {
      code: "HEMATOCRIT",
      displayPt: "Hematócrito",
      valueType: "QUANTITY",
      unit: "%",
      decimals: 1,
      answers: null,
      defaultRange: { low: 36, high: 46, text: null },
      current: null,
    },
  ],
  hasAbnormalValues: false,
  hasCriticalValues: false,
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

/** In-memory `/api/v1/inbox` with its count and the exam order review, as the server answers them. */
function fakeInboxApi(
  initial: readonly InboxItem[],
  answers: {
    readonly draftAccess?: Response;
    /** Exam order IDs that the server treats as having active critical values. */
    readonly criticalOrderIds?: readonly string[];
  } = {},
): { readonly calls: string[]; readonly patchBodies: unknown[] } {
  let items = [...initial];
  const calls: string[] = [];
  const patchBodies: unknown[] = [];
  const criticalIds = new Set([
    ...(answers.criticalOrderIds ?? []),
    ...initial
      .filter(
        (item): item is Extract<InboxItem, { kind: "EXAM_RESULT_TO_REVIEW" }> =>
          item.kind === "EXAM_RESULT_TO_REVIEW" && item.criticalValues,
      )
      .map((item) => item.examOrderId),
  ]);
  const summary = () => {
    const counts = {
      UNSIGNED_DRAFT: 0,
      EXAM_RESULT_TO_REVIEW: 0,
      PENDING_CONSENT: 0,
      INCOMING_REFERRAL: 0,
      UNSIGNED_PSYCHOLOGY_DRAFT: 0,
    };
    for (const item of items) {
      counts[item.kind] += 1;
    }
    return { counts, total: items.length };
  };
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? "GET";
      calls.push(`${method} ${url}`);
      if (url === "/api/v1/inbox") {
        return json({ data: { items, ...summary() } });
      }
      if (url === "/api/v1/inbox/count") {
        return json({ data: summary() });
      }
      if (url === `/api/v1/encounters/${ENCOUNTER_ID}/draft-access` && method === "POST") {
        return (
          answers.draftAccess ??
          json({ data: { patientId: "0193a1b2-0000-7000-8000-0000000000a2", basis: "GRANT" } })
        );
      }
      if (url === `/api/v1/exam-orders/${EXAM_ORDER_ID}/review-access` && method === "POST") {
        return json({ data: { patientId: examResult.patientId, basis: "GRANT" } });
      }
      if (url === `/api/v1/exam-orders/${EXAM_ORDER_ID}/result-values`) {
        expect(calls).toContain(`POST /api/v1/exam-orders/${EXAM_ORDER_ID}/review-access`);
        if (method === "POST") {
          items = items.map((item) =>
            item.kind === "EXAM_RESULT_TO_REVIEW" ? { ...item, abnormalValues: true } : item,
          );
          return json({ data: { ...RESULT_ENTRY, hasAbnormalValues: true } });
        }
        return json({ data: RESULT_ENTRY });
      }
      if (url === `/api/v1/exam-orders/${EXAM_ORDER_ID}` && method === "PATCH") {
        expect(calls).toContain(`POST /api/v1/exam-orders/${EXAM_ORDER_ID}/review-access`);
        const body: unknown = JSON.parse(String(init?.body));
        patchBodies.push(body);
        const acknowledged =
          typeof body === "object" &&
          body !== null &&
          "acknowledgeCriticalValues" in body &&
          body.acknowledgeCriticalValues === true;
        if (criticalIds.has(EXAM_ORDER_ID) && !acknowledged) {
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
        items = items.filter((item) => item.kind !== "EXAM_RESULT_TO_REVIEW");
        return json({ data: { id: EXAM_ORDER_ID, status: "REVIEWED" } });
      }
      return json({ error: { code: "NOT_FOUND", message: "Não encontrado." } }, 404);
    }),
  );
  return { calls, patchBodies };
}

afterEach(() => {
  publishInboxTotal(null);
});

describe("ProfessionalInbox", () => {
  it("removes a result marked as reviewed and lowers the inbox and navigation counters", async () => {
    const api = fakeInboxApi([examResult, draft]);
    const user = userEvent.setup();

    render(
      <>
        <nav aria-label="Principal">
          <Link href="/atendimento">
            Início
            <InboxCountBadge />
          </Link>
        </nav>
        <ProfessionalInbox />
      </>,
    );

    const inbox = await screen.findByRole("region", { name: "Pendências" });
    await within(inbox).findByText("Maria da Silva");
    within(inbox).getByText("2 pendências");
    await screen.findByRole("link", { name: "Início, 2 pendências" });

    await user.click(
      within(inbox).getByRole("button", {
        name: "Marcar como revisado: resultado de exame de Maria da Silva",
      }),
    );

    await within(inbox).findByText("1 pendência");
    expect(within(inbox).queryByText("Maria da Silva")).toBeNull();
    within(inbox).getByText("José Pereira");
    screen.getByRole("link", { name: "Início, 1 pendência" });
    expect(api.calls).toContain(`PATCH /api/v1/exam-orders/${EXAM_ORDER_ID}`);
    expect(api.patchBodies).toEqual([{ status: "REVIEWED" }]);
  });

  it("opens an unsigned draft in its workspace, through its access, and offers a new link only for a blocked TCLE", async () => {
    const api = fakeInboxApi([draft, blockedConsent]);
    const navigate = vi.fn<(href: string) => void>();
    const user = userEvent.setup();

    render(<ProfessionalInbox navigate={navigate} />);

    // Review I7: a draft of an earlier day needs the access to finish it before the workspace loads.
    await user.click(
      await screen.findByRole("button", { name: "Abrir prontuário de José Pereira" }),
    );

    expect(api.calls).toContain(`POST /api/v1/encounters/${ENCOUNTER_ID}/draft-access`);
    expect(navigate).toHaveBeenCalledWith(`/atendimento/${ENCOUNTER_ID}`);
    screen.getByRole("button", { name: "Reenviar TCLE de Ana Souza" });
    screen.getByText("Bloqueado");
  });

  it("sends a draft it can no longer open to the read-only chart, which asks for the reason", async () => {
    fakeInboxApi([draft], {
      draftAccess: json(
        { error: { code: "CHART_ACCESS_REASON_REQUIRED", message: "Motivo." } },
        403,
      ),
    });
    const navigate = vi.fn<(href: string) => void>();
    const user = userEvent.setup();

    render(<ProfessionalInbox navigate={navigate} />);
    await user.click(
      await screen.findByRole("button", { name: "Abrir prontuário de José Pereira" }),
    );

    expect(navigate).toHaveBeenCalledWith(`/pacientes/${draft.patientId}/prontuario`);
  });

  it('flags a result with values out of range as "Valores alterados"', async () => {
    fakeInboxApi([
      { ...examResult, abnormalValues: true },
      { ...examResult, examOrderId: ENCOUNTER_ID, patientDisplayName: "Rui Lima" },
    ]);
    render(<ProfessionalInbox />);

    const inbox = await screen.findByRole("region", { name: "Pendências" });
    const flagged = (await within(inbox).findByText("Maria da Silva")).closest("li");
    const plain = within(inbox).getByText("Rui Lima").closest("li");
    expect(
      flagged === null ? null : within(flagged).queryByText("Valores alterados"),
    ).not.toBeNull();
    expect(plain === null ? null : within(plain).queryByText("Valores alterados")).toBeNull();
  });

  it('puts a result with a critical value first, flagged "Crítico" apart from "Valores alterados"', async () => {
    fakeInboxApi([
      { ...examResult, abnormalValues: true },
      {
        ...examResult,
        examOrderId: ENCOUNTER_ID,
        patientDisplayName: "Rui Lima",
        abnormalValues: true,
        criticalValues: true,
      },
    ]);
    render(<ProfessionalInbox />);

    const inbox = await screen.findByRole("region", { name: "Pendências" });
    const critical = (await within(inbox).findByText("Rui Lima")).closest("li");
    const abnormal = within(inbox).getByText("Maria da Silva").closest("li");
    expect(critical === null ? null : within(critical).queryByText("Crítico")).not.toBeNull();
    expect(abnormal === null ? null : within(abnormal).queryByText("Crítico")).toBeNull();
    expect(
      abnormal === null ? null : within(abnormal).queryByText("Valores alterados"),
    ).not.toBeNull();
    const names = within(inbox)
      .getAllByText(/Rui Lima|Maria da Silva/)
      .map((element) => element.textContent);
    expect(names[0]).toContain("Rui Lima");
  });

  it('records a result\'s values from the inbox, typed with Tab, and flags it "Valores alterados"', async () => {
    const api = fakeInboxApi([examResult]);
    const user = userEvent.setup();

    render(<ProfessionalInbox />);
    await user.click(
      await screen.findByRole("button", {
        name: "Lançar valores do resultado de exame de Maria da Silva",
      }),
    );

    // Opening the table records the review access first, then lands on the first value.
    const hemoglobin = await screen.findByRole("textbox", { name: "Hemoglobina" });
    expect(document.activeElement).toBe(hemoglobin);
    await user.keyboard("10,2");
    await user.tab();
    await user.keyboard("31{Enter}");

    const inbox = screen.getByRole("region", { name: "Pendências" });
    await within(inbox).findByText("Valores alterados");
    expect(screen.queryByRole("textbox", { name: "Hemoglobina" })).toBeNull();
    expect(
      api.calls.filter(
        (call) => call === `POST /api/v1/exam-orders/${EXAM_ORDER_ID}/result-values`,
      ),
    ).toHaveLength(1);
  });

  it("requires explicit confirmation before reviewing a result with critical values", async () => {
    const api = fakeInboxApi([{ ...examResult, abnormalValues: true, criticalValues: true }]);
    const user = userEvent.setup();

    render(<ProfessionalInbox />);
    const inbox = await screen.findByRole("region", { name: "Pendências" });
    const markButton = await within(inbox).findByRole("button", {
      name: "Marcar como revisado: resultado de exame de Maria da Silva",
    });

    // Clicking "Marcar como revisado" opens the dialog; cancelling sends no PATCH and keeps the item.
    await user.click(markButton);
    const cancelDialog = screen.getByRole("dialog", { name: "Confirmar ciência de valor crítico" });
    await user.click(within(cancelDialog).getByRole("button", { name: "Cancelar" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(api.calls).not.toContain(`PATCH /api/v1/exam-orders/${EXAM_ORDER_ID}`);
    within(inbox).getByText("Maria da Silva");

    // Confirming "Tomei ciência do valor crítico" sends PATCH with acknowledgeCriticalValues: true.
    await user.click(markButton);
    const confirmDialog = screen.getByRole("dialog", {
      name: "Confirmar ciência de valor crítico",
    });
    await user.click(
      within(confirmDialog).getByRole("button", { name: CRITICAL_VALUES_CONFIRM_LABEL_PT_BR }),
    );

    await within(inbox).findByText("Nenhuma pendência.");
    expect(api.patchBodies).toEqual([{ status: "REVIEWED", acknowledgeCriticalValues: true }]);
  });

  it("prompts for confirmation if a critical value arrived after the inbox loaded (422 fallback)", async () => {
    const api = fakeInboxApi([examResult], { criticalOrderIds: [EXAM_ORDER_ID] });
    const user = userEvent.setup();

    render(<ProfessionalInbox />);
    const inbox = await screen.findByRole("region", { name: "Pendências" });
    await user.click(
      await within(inbox).findByRole("button", {
        name: "Marcar como revisado: resultado de exame de Maria da Silva",
      }),
    );

    const dialog = await screen.findByRole("dialog", {
      name: "Confirmar ciência de valor crítico",
    });
    await user.click(
      within(dialog).getByRole("button", { name: CRITICAL_VALUES_CONFIRM_LABEL_PT_BR }),
    );

    await within(inbox).findByText("Nenhuma pendência.");
    expect(api.patchBodies).toEqual([
      { status: "REVIEWED" },
      { status: "REVIEWED", acknowledgeCriticalValues: true },
    ]);
  });

  it("says when there is nothing pending", async () => {
    fakeInboxApi([]);

    render(<ProfessionalInbox />);

    await screen.findByText("Nenhuma pendência.");
  });
});
