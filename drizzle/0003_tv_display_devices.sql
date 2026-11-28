CREATE TYPE "public"."tv_device_status" AS ENUM('PENDING', 'PAIRED', 'REVOKED');--> statement-breakpoint
CREATE TABLE "tv_display_devices" (
	"id" uuid PRIMARY KEY NOT NULL,
	"pairing_code" varchar(12),
	"device_token_hash" char(64) NOT NULL,
	"label" varchar(120) DEFAULT 'TV Sala de Espera' NOT NULL,
	"status" "tv_device_status" DEFAULT 'PENDING' NOT NULL,
	"pairing_expires_at" timestamp with time zone NOT NULL,
	"paired_by_user_id" uuid,
	"paired_at" timestamp with time zone,
	"last_seen_at" timestamp with time zone,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tv_display_devices_pairing_code_unique" UNIQUE("pairing_code"),
	CONSTRAINT "tv_display_devices_device_token_hash_unique" UNIQUE("device_token_hash")
);
--> statement-breakpoint
ALTER TABLE "tv_display_devices" ADD CONSTRAINT "tv_display_devices_paired_by_user_id_users_id_fk" FOREIGN KEY ("paired_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_tv_display_devices_status_paired" ON "tv_display_devices" USING btree ("status","paired_at");--> statement-breakpoint
CREATE INDEX "idx_tv_display_devices_pairing_expires" ON "tv_display_devices" USING btree ("pairing_expires_at");