import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { expectNoSeriousAxeViolations } from "@/test/axe";
import { FinanceiroClient } from "./financeiro-client";

const PAID = {
  id: "01900000-0000-7000-8000-0000000000p1",
  receiptNumber: "REC-20261212-4A94",
  patientId: "01900000-0000-7000-8000-0000000000a1",
  patientDisplayName: "Maria Clara Souza Santos",
  appointmentId: null,
  encounterId: null,
  serviceName: "Consulta clínica geral",
  amountCents: 25000,
  paymentMethod: "PIX",
  status: "PAID",
  notes: null,
  receivedByUserId: "01900000-0000-7000-8000-0000000000u1",
  receivedByName: "Juliana Ferreira",
  paidAt: "2026-12-12T16:11:00.000Z",
  cancelledAt: null,
  cancellationReason: null,
  createdAt: "2026-12-12T16:11:00.000Z",
};

const CANCELLED = {
  ...PAID,
  id: "01900000-0000-7000-8000-0000000000p2",
  receiptNumber: "REC-20261212-5EC8",
  patientDisplayName: "Antônio Carlos Pereira Lima",
  amountCents: 18000,
  paymentMethod: "CREDIT_CARD",
  status: "CANCELLED",
  cancellationReason: "Lançamento em duplicidade",
};

const SUMMARY = {
  totalPaidCents: 25000,
  countPaid: 1,
  countCancelled: 1,
  byMethod: { PIX: 25000, CREDIT_CARD: 0, DEBIT_CARD: 0, CASH: 0, TRANSFER: 0 },
};

const EMPTY_SUMMARY = {
  totalPaidCents: 0,
  countPaid: 0,
  countCancelled: 0,
  byMethod: { PIX: 0, CREDIT_CARD: 0, DEBIT_CARD: 0, CASH: 0, TRANSFER: 0 },
};

const PRICE = {
  id: "01900000-0000-7000-8000-0000000000s1",
  name: "Consulta clínica geral",
  specialtyId: null,
  specialtyName: null,
  amountCents: 25000,
  isActive: true,
  createdAt: "2026-12-01T12:00:00.000Z",
  updatedAt: "2026-12-01T12:00:00.000Z",
};

const PATIENT = {
  id: "01900000-0000-7000-8000-0000000000a1",
  cpf: "52998224725",
  fullName: "Maria Clara Souza Santos",
  socialName: null,
  phone: "(71) 99999-0000",
};

interface Call {
  readonly method: string;
  readonly url: string;
  readonly body: unknown;
}

interface ApiOptions {
  readonly payments?: readonly object[];
  readonly prices?: readonly object[];
  readonly failPayments?: boolean;
  /** Holds every POST until the test releases it. */
  readonly holdPosts?: Promise<void>;
  /** The first POST is recorded but its response never arrives (the connection drops). */
  readonly dropFirstPost?: boolean;
}

/** An in-memory fake of the cashier's API: daily payments, prices, patients and the writes. */
function stubCashierApi(options: ApiOptions = {}): { readonly calls: Call[] } {
  const calls: Call[] = [];
  let payments = [...(options.payments ?? [])];
  vi.stubGlobal("fetch", async (input: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const body: unknown = typeof init?.body === "string" ? JSON.parse(init.body) : null;
    calls.push({ method, url: input, body });
    if (input.startsWith("/api/v1/finance/payments?") && method === "GET") {
      if (options.failPayments === true) {
        return Response.json({ error: { message: "Erro interno." } }, { status: 500 });
      }
      const summary = payments.length === 0 ? EMPTY_SUMMARY : SUMMARY;
      return Response.json({ data: { dateBahia: "2026-12-12", payments, summary } });
    }
    if (input === "/api/v1/finance/prices") {
      return Response.json({ data: options.prices ?? [PRICE] });
    }
    if (input.startsWith("/api/v1/patients?")) {
      return Response.json({ data: [PATIENT] });
    }
    if (input === "/api/v1/finance/payments" && method === "POST") {
      await options.holdPosts;
      const posts = calls.filter((call) => call.method === "POST").length;
      if (options.dropFirstPost === true && posts === 1) {
        throw new TypeError("Failed to fetch");
      }
      const created = { ...PAID, id: `new-${calls.length}`, receiptNumber: "REC-20261212-NEW1" };
      payments = [created, ...payments];
      return Response.json({ data: created }, { status: 201 });
    }
    if (input.startsWith("/api/v1/finance/payments/") && method === "PATCH") {
      return Response.json({ data: { ...PAID, status: "CANCELLED" } });
    }
    return Response.json({ error: { message: "Não encontrado." } }, { status: 404 });
  });
  return { calls };
}

describe("FinanceiroClient (Caixa)", () => {
  it("heads the page 'Caixa' with one primary action, the CSV export and the day's figures", async () => {
    stubCashierApi({ payments: [PAID, CANCELLED] });
    render(<FinanceiroClient isAdmin={false} />);

    expect(screen.getByRole("heading", { level: 1, name: "Caixa" })).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Registrar pagamento" })).toHaveLength(1);
    const csv = screen.getByRole("link", { name: "Exportar CSV" });
    expect(csv.getAttribute("href")).toMatch(
      /^\/api\/v1\/finance\/payments\?date=\d{4}-\d{2}-\d{2}&format=csv$/,
    );

    const table = await screen.findByRole("table");
    const rows = within(table).getAllByRole("row");
    expect(rows).toHaveLength(3);
    expect(rows[1]?.textContent).toContain("Maria Clara Souza Santos");
    expect(rows[1]?.textContent).toContain("Pago");
    expect(rows[2]?.textContent).toContain("Estornado");
    expect(rows[2]?.textContent).not.toContain("Cancelado");
    expect(rows[2]?.textContent).toContain("Motivo: Lançamento em duplicidade");

    const summary = screen.getByRole("region", { name: "Resumo do caixa" });
    // Intl separates "R$" from the amount with a no-break space.
    expect(within(summary).getByText("Total recebido").nextElementSibling?.textContent).toBe(
      "R$ 250,00",
    );
    expect(within(summary).getByText("1 estornado")).toBeTruthy();
  });

  it("keeps 'Estornar' out of the row: it sits in the row's menu, only for paid payments", async () => {
    stubCashierApi({ payments: [PAID, CANCELLED] });
    render(<FinanceiroClient isAdmin={false} />);

    await screen.findByRole("table");
    expect(screen.queryByRole("button", { name: /estornar/i })).toBeNull();
    expect(
      screen.getByRole("button", { name: "Mais ações para o recibo REC-20261212-4A94" }),
    ).toBeTruthy();
    expect(
      screen.queryByRole("button", { name: "Mais ações para o recibo REC-20261212-5EC8" }),
    ).toBeNull();
    expect(
      screen
        .getByRole("link", { name: "Abrir recibo REC-20261212-4A94 (PDF)" })
        .getAttribute("href"),
    ).toBe(`/api/v1/finance/payments/${PAID.id}/receipt`);
  });

  it("says so when the day has no payments", async () => {
    stubCashierApi({ payments: [] });
    const { container } = render(<FinanceiroClient isAdmin={false} />);

    expect(await screen.findByText("Nenhum pagamento nesta data")).toBeTruthy();
    expect(screen.queryByRole("table")).toBeNull();
    await expectNoSeriousAxeViolations(container);
  });

  it("offers a retry when the day's payments fail to load", async () => {
    const api = stubCashierApi({ failPayments: true });
    const user = userEvent.setup();
    render(<FinanceiroClient isAdmin={false} />);

    expect((await screen.findByRole("alert")).textContent).toContain("Erro interno.");
    const before = api.calls.length;
    await user.click(screen.getByRole("button", { name: "Tentar novamente" }));
    await waitFor(() => {
      expect(api.calls.length).toBeGreaterThan(before);
    });
  });

  it("registers a payment from the dialog and offers its receipt", async () => {
    const api = stubCashierApi({ payments: [] });
    const user = userEvent.setup();
    render(<FinanceiroClient isAdmin={false} />);
    await screen.findByText("Nenhum pagamento nesta data");

    await user.click(screen.getByRole("button", { name: "Registrar pagamento" }));
    const dialog = await screen.findByRole("dialog", { name: "Registrar pagamento" });
    await user.type(within(dialog).getByLabelText(/^Paciente/), "Maria");
    await user.click(
      await within(dialog).findByRole("button", { name: /Maria Clara Souza Santos/ }),
    );
    await user.click(within(dialog).getByRole("button", { name: /Consulta clínica geral/ }));
    await user.click(within(dialog).getByRole("radio", { name: "Dinheiro" }));
    await user.click(within(dialog).getByRole("button", { name: "Confirmar pagamento" }));

    const message = await screen.findByText("Pagamento REC-20261212-NEW1 registrado (R$ 250,00).");
    const status = message.closest<HTMLElement>('[role="status"]');
    if (status === null) throw new Error("the confirmation is not announced");
    expect(
      within(status).getByRole("link", { name: "Abrir recibo (PDF)" }).getAttribute("href"),
    ).toMatch(/^\/api\/v1\/finance\/payments\/new-\d+\/receipt$/);
    const post = api.calls.find((call) => call.method === "POST");
    expect(post?.body).toEqual({
      idempotencyKey: expect.stringMatching(/^[0-9a-f-]{36}$/),
      patientId: PATIENT.id,
      serviceName: "Consulta clínica geral",
      amountCents: 25000,
      paymentMethod: "CASH",
      notes: null,
    });
    expect(await screen.findByRole("table")).toBeTruthy();
  });

  it("retries a payment whose answer was lost with the same key, so it is not charged twice", async () => {
    const api = stubCashierApi({ payments: [], dropFirstPost: true });
    const user = userEvent.setup();
    render(<FinanceiroClient isAdmin={false} />);
    await screen.findByText("Nenhum pagamento nesta data");

    await user.click(screen.getByRole("button", { name: "Registrar pagamento" }));
    const dialog = await screen.findByRole("dialog", { name: "Registrar pagamento" });
    await user.type(within(dialog).getByLabelText(/^Paciente/), "Maria");
    await user.click(
      await within(dialog).findByRole("button", { name: /Maria Clara Souza Santos/ }),
    );
    await user.click(within(dialog).getByRole("button", { name: /Consulta clínica geral/ }));
    await user.click(within(dialog).getByRole("button", { name: "Confirmar pagamento" }));
    await within(dialog).findByText("Falha de conexão ao registrar o pagamento. Tente novamente.");
    await user.click(within(dialog).getByRole("button", { name: "Confirmar pagamento" }));

    await screen.findByText("Pagamento REC-20261212-NEW1 registrado (R$ 250,00).");
    const keys = api.calls
      .filter((call) => call.method === "POST")
      .map((call) =>
        typeof call.body === "object" && call.body !== null && "idempotencyKey" in call.body
          ? call.body.idempotencyKey
          : undefined,
      );
    expect(keys).toHaveLength(2);
    expect(typeof keys[0]).toBe("string");
    expect(keys[1]).toBe(keys[0]);
  });

  it("does not send the payment without a patient, and says what is missing", async () => {
    const api = stubCashierApi({ payments: [] });
    const user = userEvent.setup();
    render(<FinanceiroClient isAdmin={false} />);

    await user.click(screen.getByRole("button", { name: "Registrar pagamento" }));
    const dialog = await screen.findByRole("dialog", { name: "Registrar pagamento" });
    await user.click(within(dialog).getByRole("button", { name: "Confirmar pagamento" }));

    expect(within(dialog).getByText("Selecione o paciente que está pagando.")).toBeTruthy();
    expect(within(dialog).getByText("Informe o serviço (mínimo 2 caracteres).")).toBeTruthy();
    expect(api.calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("sends one payment however fast the confirm button is pressed twice", async () => {
    let release = (): void => undefined;
    const holdPosts = new Promise<void>((resolve) => {
      release = resolve;
    });
    const api = stubCashierApi({ payments: [], holdPosts });
    const user = userEvent.setup();
    render(<FinanceiroClient isAdmin={false} />);

    await user.click(screen.getByRole("button", { name: "Registrar pagamento" }));
    const dialog = await screen.findByRole("dialog", { name: "Registrar pagamento" });
    await user.type(within(dialog).getByLabelText(/^Paciente/), "Maria");
    await user.click(
      await within(dialog).findByRole("button", { name: /Maria Clara Souza Santos/ }),
    );
    await user.click(within(dialog).getByRole("button", { name: /Consulta clínica geral/ }));
    const confirm = within(dialog).getByRole("button", { name: "Confirmar pagamento" });
    await user.click(confirm);
    await user.click(confirm);
    release();

    await screen.findByText(/Pagamento REC-20261212-NEW1 registrado/);
    expect(api.calls.filter((call) => call.method === "POST")).toHaveLength(1);
  });

  it("refunds a payment after asking for the reason", async () => {
    const api = stubCashierApi({ payments: [PAID] });
    const user = userEvent.setup();
    render(<FinanceiroClient isAdmin={false} />);

    await user.click(
      await screen.findByRole("button", { name: "Mais ações para o recibo REC-20261212-4A94" }),
    );
    await user.click(screen.getByRole("menuitem", { name: "Estornar pagamento", hidden: true }));
    const dialog = await screen.findByRole("dialog", { name: "Estornar pagamento" });
    await user.click(within(dialog).getByRole("button", { name: "Confirmar estorno" }));
    expect(within(dialog).getByText("Informe o motivo (mínimo 3 caracteres).")).toBeTruthy();
    expect(api.calls.some((call) => call.method === "PATCH")).toBe(false);

    await user.type(within(dialog).getByLabelText("Motivo do estorno"), "Desistência do paciente");
    await user.click(within(dialog).getByRole("button", { name: "Confirmar estorno" }));

    expect(
      (await screen.findByText("Pagamento REC-20261212-4A94 estornado.")).closest(
        '[role="status"]',
      ),
    ).not.toBeNull();
    const patch = api.calls.find((call) => call.method === "PATCH");
    expect(patch?.url).toBe(`/api/v1/finance/payments/${PAID.id}`);
    expect(patch?.body).toEqual({ reason: "Desistência do paciente" });
  });

  it("lets an ADMIN add and edit services; reception only charges them", async () => {
    stubCashierApi({ payments: [] });
    const { unmount } = render(<FinanceiroClient isAdmin={false} />);
    expect(
      await screen.findByRole("button", { name: "Cobrar Consulta clínica geral" }),
    ).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Novo serviço" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Editar Consulta clínica geral" })).toBeNull();
    unmount();

    const api = stubCashierApi({ payments: [] });
    const user = userEvent.setup();
    render(<FinanceiroClient isAdmin />);
    await user.click(await screen.findByRole("button", { name: "Editar Consulta clínica geral" }));
    const dialog = await screen.findByRole("dialog", { name: "Editar serviço" });
    const amount = within(dialog).getByLabelText("Valor padrão (R$)");
    await user.clear(amount);
    await user.type(amount, "280,00");
    await user.click(within(dialog).getByRole("button", { name: "Salvar serviço" }));

    await screen.findByText('Serviço "Consulta clínica geral" atualizado.');
    expect(api.calls.find((call) => call.method === "POST")?.body).toEqual({
      id: PRICE.id,
      name: "Consulta clínica geral",
      amountCents: 28000,
      isActive: true,
    });
  });

  it("opens 'Cobrar' with the service and its price already filled in", async () => {
    stubCashierApi({ payments: [] });
    const user = userEvent.setup();
    render(<FinanceiroClient isAdmin={false} />);

    await user.click(await screen.findByRole("button", { name: "Cobrar Consulta clínica geral" }));
    const dialog = await screen.findByRole("dialog", { name: "Registrar pagamento" });
    expect(within(dialog).getByLabelText<HTMLInputElement>("Serviço").value).toBe(
      "Consulta clínica geral",
    );
    expect(within(dialog).getByLabelText<HTMLInputElement>("Valor (R$)").value).toBe("250,00");
  });

  it("says the highest amount accepted when the amount is above it", async () => {
    const api = stubCashierApi({ payments: [] });
    const user = userEvent.setup();
    render(<FinanceiroClient isAdmin={false} />);

    await user.click(screen.getByRole("button", { name: "Registrar pagamento" }));
    const dialog = await screen.findByRole("dialog", { name: "Registrar pagamento" });
    await user.type(within(dialog).getByLabelText("Valor (R$)"), "1.234.567,89");
    await user.click(within(dialog).getByRole("button", { name: "Confirmar pagamento" }));

    expect(within(dialog).getByText("O valor máximo é R$ 1.000.000,00.")).toBeTruthy();
    expect(api.calls.some((call) => call.method === "POST")).toBe(false);
  });

  it("clears the refund notice when another day of the cashier is opened", async () => {
    stubCashierApi({ payments: [PAID] });
    const user = userEvent.setup();
    render(<FinanceiroClient isAdmin={false} />);

    await user.click(
      await screen.findByRole("button", { name: "Mais ações para o recibo REC-20261212-4A94" }),
    );
    await user.click(screen.getByRole("menuitem", { name: "Estornar pagamento", hidden: true }));
    const dialog = await screen.findByRole("dialog", { name: "Estornar pagamento" });
    await user.type(within(dialog).getByLabelText("Motivo do estorno"), "Desistência do paciente");
    await user.click(within(dialog).getByRole("button", { name: "Confirmar estorno" }));
    await screen.findByText("Pagamento REC-20261212-4A94 estornado.");

    fireEvent.change(screen.getByLabelText("Data do caixa"), { target: { value: "2026-12-11" } });

    expect(screen.queryByText("Pagamento REC-20261212-4A94 estornado.")).toBeNull();
  });
});
