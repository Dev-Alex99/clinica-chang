CREATE TABLE "tv_pairing_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"pairing_code" varchar(12) NOT NULL,
	"device_token_hash" char(64) NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tv_pairing_requests_pairing_code_unique" UNIQUE("pairing_code"),
	CONSTRAINT "tv_pairing_requests_device_token_hash_unique" UNIQUE("device_token_hash")
);
--> statement-breakpoint
CREATE INDEX "idx_tv_pairing_requests_expires_at" ON "tv_pairing_requests" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "idx_appointments_clinic_date_status" ON "appointments" USING btree ("clinic_id","scheduled_start","status");--> statement-breakpoint
CREATE INDEX "idx_encounters_clinic_checked_in_at" ON "encounters" USING btree ("clinic_id","checked_in_at");--> statement-breakpoint
CREATE INDEX "idx_encounters_clinic_called_at" ON "encounters" USING btree ("clinic_id","called_at") WHERE "encounters"."called_at" IS NOT NULL;