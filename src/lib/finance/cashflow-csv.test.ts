import { describe, expect, it } from "vitest";
import { formatDailyCashflowCsv } from "./cashflow-csv";
import type { DailyPaymentsReport } from "./finance-schemas";

const PAID_AT = new Date("2026-12-12T13:11:00.000Z");

const REPORT: DailyPaymentsReport = {
  dateBahia: "2026-12-12",
  payments: [
    {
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
      paidAt: PAID_AT,
      cancelledAt: null,
      cancellationReason: null,
      createdAt: PAID_AT,
    },
  ],
  summary: {
    totalPaidCents: 25000,
    countPaid: 1,
    countCancelled: 0,
    byMethod: { PIX: 25000, CREDIT_CARD: 0, DEBIT_CARD: 0, CASH: 0, TRANSFER: 0 },
  },
};

function rows(csv: string): string[][] {
  return csv
    .replace(/^﻿/, "")
    .trimEnd()
    .split("\r\n")
    .map((line) => line.split(";"));
}

describe("daily cashflow CSV (QA 06/08, F18)", () => {
  it("names the payment method as the cashier screen does", () => {
    const [, payment] = rows(formatDailyCashflowCsv(REPORT));

    expect(payment?.[4]).toBe("Pix");
  });

  it("dates the TOTAL row as dd/mm/aaaa", () => {
    const total = rows(formatDailyCashflowCsv(REPORT)).at(-1);

    expect(total?.[0]).toBe("TOTAL PAGO");
    expect(total?.[1]).toBe("12/12/2026");
  });
});
