ALTER TABLE "payments" DROP CONSTRAINT "payments_receipt_number_unique";--> statement-breakpoint
DROP INDEX "idx_payments_paid_at_status";--> statement-breakpoint
CREATE INDEX "idx_payments_clinic_paid_at" ON "payments" USING btree ("clinic_id","paid_at");