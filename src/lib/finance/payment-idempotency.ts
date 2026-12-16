import { eq, sql } from "drizzle-orm";
import { payments } from "@/db/schema";
import type { Payment } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";
import type { PaymentDto } from "./finance-schemas";

/** The same idempotency key sent with another payment, or by another user (409). */
export class PaymentRequestConflictError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "IDEMPOTENCY_KEY_REUSED" as const;
  public readonly userMessagePtBr =
    "Este pagamento já foi registrado com outros dados. Feche a janela e confira os pagamentos do dia antes de registrar de novo.";

  constructor() {
    super("Payment idempotency key reused with a different request");
    this.name = "PaymentRequestConflictError";
  }
}

/**
 * Serializes every payment request carrying `idempotencyKey` in this clinic until the transaction
 * ends. It is the first lock the recording transaction takes (see `row-locks.ts`).
 */
export async function lockPaymentRequest(tx: TenantTx, idempotencyKey: string): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`payment-request:${tx.__tenant}:${idempotencyKey}`}, 0))`,
  );
}

/** What a retry must repeat to be the same payment: everything the cashier typed, and who. */
export type PaymentRequest = Pick<
  Payment,
  | "patientId"
  | "appointmentId"
  | "encounterId"
  | "serviceName"
  | "amountCents"
  | "paymentMethod"
  | "notes"
  | "receivedByUserId"
> & { readonly idempotencyKey: string };

function sameRequest(existing: Payment, request: PaymentRequest): boolean {
  return (
    existing.patientId === request.patientId &&
    existing.appointmentId === request.appointmentId &&
    existing.encounterId === request.encounterId &&
    existing.serviceName === request.serviceName &&
    existing.amountCents === request.amountCents &&
    existing.paymentMethod === request.paymentMethod &&
    existing.notes === request.notes &&
    existing.receivedByUserId === request.receivedByUserId
  );
}

/**
 * Runs `record` once per idempotency key, inside the recording transaction: the key's lock first,
 * then either the payment an earlier request with this key recorded, or `record()`. A key reused
 * for another payment is refused rather than replayed. A request that fails records nothing, so
 * its retry with the same key records normally.
 */
export async function recordPaymentOnce(
  tx: TenantTx,
  request: PaymentRequest,
  record: () => Promise<Payment>,
): Promise<Payment> {
  await lockPaymentRequest(tx, request.idempotencyKey);
  const [existing] = await tx
    .select()
    .from(payments)
    .where(eq(payments.idempotencyKey, request.idempotencyKey))
    .limit(1);
  if (existing === undefined) {
    return record();
  }
  if (!sameRequest(existing, request)) {
    throw new PaymentRequestConflictError();
  }
  return existing;
}

/** The API view of a payment row, with the names the row only references. */
export function toPaymentDto(
  row: Payment,
  names: { readonly patientDisplayName: string; readonly receivedByName: string },
): PaymentDto {
  return {
    id: row.id,
    receiptNumber: row.receiptNumber,
    patientId: row.patientId,
    patientDisplayName: names.patientDisplayName,
    appointmentId: row.appointmentId,
    encounterId: row.encounterId,
    serviceName: row.serviceName,
    amountCents: row.amountCents,
    paymentMethod: row.paymentMethod,
    status: row.status,
    notes: row.notes,
    receivedByUserId: row.receivedByUserId,
    receivedByName: names.receivedByName,
    paidAt: row.paidAt,
    cancelledAt: row.cancelledAt,
    cancellationReason: row.cancellationReason,
    createdAt: row.createdAt,
  };
}
