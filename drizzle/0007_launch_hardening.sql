ALTER TABLE "sessions" ADD COLUMN "locked_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "idx_encounters_checked_in_at" ON "encounters" USING btree ("checked_in_at");--> statement-breakpoint
CREATE INDEX "idx_audit_created_at" ON "audit_logs" USING btree ("created_at");