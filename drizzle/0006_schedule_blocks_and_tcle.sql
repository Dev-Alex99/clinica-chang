CREATE TYPE "public"."consent_term_status" AS ENUM('PENDING', 'SIGNED', 'EXPIRED');--> statement-breakpoint
CREATE TYPE "public"."schedule_block_type" AS ENUM('HOLIDAY', 'VACATION', 'UNAVAILABLE', 'MAINTENANCE');--> statement-breakpoint
CREATE TABLE "consent_terms" (
	"id" uuid PRIMARY KEY NOT NULL,
	"patient_id" uuid NOT NULL,
	"encounter_id" uuid,
	"professional_id" uuid NOT NULL,
	"template_key" varchar(80) NOT NULL,
	"title" varchar(200) NOT NULL,
	"body_text" text NOT NULL,
	"token_hash" char(64) NOT NULL,
	"status" "consent_term_status" DEFAULT 'PENDING' NOT NULL,
	"signature_data_url" text,
	"signer_name" varchar(160),
	"signer_cpf" varchar(14),
	"signer_ip" "inet",
	"content_hash" char(64),
	"expires_at" timestamp with time zone NOT NULL,
	"signed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "consent_terms_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "schedule_blocks" (
	"id" uuid PRIMARY KEY NOT NULL,
	"professional_id" uuid,
	"start_date" date NOT NULL,
	"end_date" date NOT NULL,
	"start_time" varchar(5),
	"end_time" varchar(5),
	"block_type" "schedule_block_type" DEFAULT 'UNAVAILABLE' NOT NULL,
	"reason" varchar(200) NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_schedule_blocks_date_range" CHECK ("schedule_blocks"."end_date" >= "schedule_blocks"."start_date")
);
--> statement-breakpoint
ALTER TABLE "consent_terms" ADD CONSTRAINT "consent_terms_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consent_terms" ADD CONSTRAINT "consent_terms_encounter_id_encounters_id_fk" FOREIGN KEY ("encounter_id") REFERENCES "public"."encounters"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consent_terms" ADD CONSTRAINT "consent_terms_professional_id_professionals_id_fk" FOREIGN KEY ("professional_id") REFERENCES "public"."professionals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_blocks" ADD CONSTRAINT "schedule_blocks_professional_id_professionals_id_fk" FOREIGN KEY ("professional_id") REFERENCES "public"."professionals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_blocks" ADD CONSTRAINT "schedule_blocks_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_consent_terms_patient_created" ON "consent_terms" USING btree ("patient_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_consent_terms_encounter" ON "consent_terms" USING btree ("encounter_id");--> statement-breakpoint
CREATE INDEX "idx_schedule_blocks_dates_prof" ON "schedule_blocks" USING btree ("start_date","end_date","professional_id");