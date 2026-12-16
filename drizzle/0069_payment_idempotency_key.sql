-- Reliability audit 2026-12-16: the cashier's "Confirmar pagamento" retried after a lost response
-- recorded a second PAID payment. Each dialog now sends an idempotency key; a retry with the same
-- key replays the recorded payment. Older rows keep NULL (distinct in a unique index).
-- Deploy: none. Adds a nullable column (catalog only) and builds a unique index on the small
-- payments table, which blocks payment writes for well under a second.
ALTER TABLE "payments" ADD COLUMN "idempotency_key" uuid;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_payments_clinic_idempotency_key" ON "payments" USING btree ("clinic_id","idempotency_key");
