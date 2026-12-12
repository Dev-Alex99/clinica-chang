import { describe, expect, it } from "vitest";
import { extractPdfRawStreamText } from "@/test/pdf-text";
import { renderPaymentReceiptPdf } from "./receipt-pdf";

const clinic = {
  clinicName: "Clínica Teste",
  address: "Rua Teste, nº 1",
  city: "Itabuna - BA",
  phone: null,
  email: null,
  cnpj: null,
  cnes: null,
};

describe("payment receipt PDF", () => {
  it("names a refunded payment 'Estornado', never 'Cancelado' (spec 05/17)", async () => {
    const pdf = await renderPaymentReceiptPdf({
      receiptNumber: "REC-20261212-0001",
      serviceName: "Consulta particular",
      amountCents: 15000,
      paymentMethod: "PIX",
      status: "CANCELLED",
      notes: null,
      paidAt: new Date("2026-12-12T13:00:00.000Z"),
      cancelledAt: new Date("2026-12-12T14:00:00.000Z"),
      cancellationReason: "Pagamento em duplicidade",
      patient: { fullName: "Maria Fernanda Souza", socialName: null, cpf: null },
      receivedByName: "Recepção",
      clinic,
    });

    const text = await extractPdfRawStreamText(pdf);
    expect(text).toContain("Status: Estornado");
    expect(text).toContain("RECIBO ESTORNADO");
    expect(text).not.toMatch(/cancelad/i);
  });

  it("names the payment method as the cashier screen and CSV do ('Pix', not 'PIX')", async () => {
    const pdf = await renderPaymentReceiptPdf({
      receiptNumber: "REC-20261212-0002",
      serviceName: "Consulta particular",
      amountCents: 15000,
      paymentMethod: "PIX",
      status: "PAID",
      notes: null,
      paidAt: new Date("2026-12-12T13:00:00.000Z"),
      cancelledAt: null,
      cancellationReason: null,
      patient: { fullName: "Maria Fernanda Souza", socialName: null, cpf: null },
      receivedByName: "Recepção",
      clinic,
    });

    const text = await extractPdfRawStreamText(pdf);
    expect(text).toContain("Forma de Pagamento: Pix");
    expect(text).toContain("liquidado por meio de Pix.");
    expect(text).not.toContain("PIX");
  });
});
