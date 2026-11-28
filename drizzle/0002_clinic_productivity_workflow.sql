CREATE TYPE "public"."clinical_template_category" AS ENUM('PRESCRIPTION', 'EXAM_REQUEST', 'MEDICAL_CERTIFICATE', 'ULTRASOUND_REPORT', 'SOAP_SNIPPET');--> statement-breakpoint
CREATE TYPE "public"."internal_referral_kind" AS ENUM('INTERNAL_REFERRAL', 'RETURN_SUGGESTION');--> statement-breakpoint
CREATE TYPE "public"."internal_referral_status" AS ENUM('PENDING', 'ENQUEUED', 'SCHEDULED', 'DISMISSED');--> statement-breakpoint
CREATE TYPE "public"."internal_referral_urgency" AS ENUM('SAME_DAY', 'SCHEDULED');--> statement-breakpoint
CREATE TABLE "clinical_templates" (
	"id" uuid PRIMARY KEY NOT NULL,
	"professional_id" uuid NOT NULL,
	"category" "clinical_template_category" NOT NULL,
	"title" varchar(160) NOT NULL,
	"content" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "document_share_links" (
	"id" uuid PRIMARY KEY NOT NULL,
	"document_id" uuid NOT NULL,
	"token_hash" char(64) NOT NULL,
	"created_by_user_id" uuid NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"access_count" integer DEFAULT 0 NOT NULL,
	"failed_attempts" integer DEFAULT 0 NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "document_share_links_token_hash_unique" UNIQUE("token_hash"),
	CONSTRAINT "chk_document_share_links_counts" CHECK ("document_share_links"."access_count" >= 0 AND "document_share_links"."failed_attempts" >= 0)
);
--> statement-breakpoint
CREATE TABLE "internal_referrals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"patient_id" uuid NOT NULL,
	"source_encounter_id" uuid,
	"from_professional_id" uuid NOT NULL,
	"target_specialty_id" uuid,
	"target_professional_id" uuid,
	"kind" "internal_referral_kind" NOT NULL,
	"urgency" "internal_referral_urgency" DEFAULT 'SAME_DAY' NOT NULL,
	"suggested_days" integer,
	"notes" text,
	"status" "internal_referral_status" DEFAULT 'PENDING' NOT NULL,
	"resolved_by_user_id" uuid,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_internal_referrals_suggested_days" CHECK ("internal_referrals"."suggested_days" IS NULL OR "internal_referrals"."suggested_days" > 0)
);
--> statement-breakpoint
CREATE TABLE "patient_onboarding_links" (
	"id" uuid PRIMARY KEY NOT NULL,
	"token_hash" char(64) NOT NULL,
	"created_by_user_id" uuid,
	"expected_name" varchar(160),
	"expected_phone" varchar(20),
	"expires_at" timestamp with time zone NOT NULL,
	"used_at" timestamp with time zone,
	"patient_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "patient_onboarding_links_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "clinical_templates" ADD CONSTRAINT "clinical_templates_professional_id_professionals_id_fk" FOREIGN KEY ("professional_id") REFERENCES "public"."professionals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_share_links" ADD CONSTRAINT "document_share_links_document_id_clinical_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."clinical_documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_share_links" ADD CONSTRAINT "document_share_links_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "internal_referrals" ADD CONSTRAINT "internal_referrals_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "internal_referrals" ADD CONSTRAINT "internal_referrals_source_encounter_id_encounters_id_fk" FOREIGN KEY ("source_encounter_id") REFERENCES "public"."encounters"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "internal_referrals" ADD CONSTRAINT "internal_referrals_from_professional_id_professionals_id_fk" FOREIGN KEY ("from_professional_id") REFERENCES "public"."professionals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "internal_referrals" ADD CONSTRAINT "internal_referrals_target_specialty_id_specialties_id_fk" FOREIGN KEY ("target_specialty_id") REFERENCES "public"."specialties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "internal_referrals" ADD CONSTRAINT "internal_referrals_target_professional_id_professionals_id_fk" FOREIGN KEY ("target_professional_id") REFERENCES "public"."professionals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "internal_referrals" ADD CONSTRAINT "internal_referrals_resolved_by_user_id_users_id_fk" FOREIGN KEY ("resolved_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_onboarding_links" ADD CONSTRAINT "patient_onboarding_links_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_onboarding_links" ADD CONSTRAINT "patient_onboarding_links_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_clinical_templates_prof_category" ON "clinical_templates" USING btree ("professional_id","category");--> statement-breakpoint
CREATE INDEX "idx_document_share_links_document" ON "document_share_links" USING btree ("document_id");--> statement-breakpoint
CREATE INDEX "idx_document_share_links_expires_at" ON "document_share_links" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "idx_internal_referrals_status_created" ON "internal_referrals" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "idx_internal_referrals_patient" ON "internal_referrals" USING btree ("patient_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_internal_referrals_source_encounter" ON "internal_referrals" USING btree ("source_encounter_id");--> statement-breakpoint
CREATE INDEX "idx_patient_onboarding_links_expires_at" ON "patient_onboarding_links" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "idx_patient_onboarding_links_patient" ON "patient_onboarding_links" USING btree ("patient_id");