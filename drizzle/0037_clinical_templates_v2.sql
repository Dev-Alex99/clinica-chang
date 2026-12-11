CREATE TYPE "public"."clinical_template_scope" AS ENUM('PERSONAL', 'CLINIC');--> statement-breakpoint
ALTER TYPE "public"."clinical_template_category" ADD VALUE 'PRESCRIPTION_ITEM';--> statement-breakpoint
ALTER TYPE "public"."clinical_template_category" ADD VALUE 'PSYCHOLOGY_SESSION';--> statement-breakpoint
ALTER TABLE "clinical_templates" ADD COLUMN "scope" "clinical_template_scope" DEFAULT 'PERSONAL' NOT NULL;--> statement-breakpoint
ALTER TABLE "clinical_templates" ADD COLUMN "trigger" varchar(24);--> statement-breakpoint
ALTER TABLE "clinical_templates" ADD COLUMN "updated_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "clinical_templates" ADD CONSTRAINT "clinical_templates_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_clinical_templates_clinic_scope_category" ON "clinical_templates" USING btree ("clinic_id","scope","category");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_clinical_templates_personal_trigger" ON "clinical_templates" USING btree ("clinic_id","professional_id","trigger") WHERE "clinical_templates"."scope" = 'PERSONAL' AND "clinical_templates"."trigger" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_clinical_templates_clinic_trigger" ON "clinical_templates" USING btree ("clinic_id","trigger") WHERE "clinical_templates"."scope" = 'CLINIC' AND "clinical_templates"."trigger" IS NOT NULL;--> statement-breakpoint
ALTER TABLE "clinical_templates" ADD CONSTRAINT "ck_clinical_templates_trigger_snippet_only" CHECK ("clinical_templates"."trigger" IS NULL OR "clinical_templates"."category"::text = 'SOAP_SNIPPET');--> statement-breakpoint
ALTER TABLE "clinical_templates" ADD CONSTRAINT "ck_clinical_templates_psychology_personal" CHECK ("clinical_templates"."category"::text <> 'PSYCHOLOGY_SESSION' OR "clinical_templates"."scope" = 'PERSONAL');