-- Expand step of multi-tenancy (spec 02, ticket 01). Clinic nº 1 gets a fixed id, and every
-- existing row joins it through a constant column default: adding a column with a constant
-- default only changes the catalog, so no row is rewritten or UPDATEd and the immutability
-- triggers of signed records, issued documents and audit_logs never fire.

-- The clinic of the current TenantScope: set per transaction with set_config('app.clinic_id', id, true).
-- NULLIF: once a transaction-local setting ends, the connection reports '' instead of NULL.
CREATE FUNCTION app_current_clinic_id() RETURNS uuid
LANGUAGE sql
STABLE
PARALLEL SAFE
AS $$
  SELECT NULLIF(current_setting('app.clinic_id', true), '')::uuid
$$;
--> statement-breakpoint
CREATE TYPE "public"."clinic_status" AS ENUM('ACTIVE', 'SUSPENDED');--> statement-breakpoint
CREATE TABLE "clinics" (
	"id" uuid PRIMARY KEY NOT NULL,
	"slug" varchar(60) NOT NULL,
	"display_name" text NOT NULL,
	"legal_name" text NOT NULL,
	"cnpj" varchar(32),
	"cnes" varchar(32),
	"address_street" text,
	"address_number" varchar(20),
	"address_complement" text,
	"address_neighborhood" text,
	"address_cep" char(8),
	"address_uf" char(2),
	"city" varchar(120),
	"phone" varchar(40),
	"email" varchar(160),
	"verification_prefix" varchar(4) NOT NULL,
	"status" "clinic_status" DEFAULT 'ACTIVE' NOT NULL,
	"timezone" varchar(64) DEFAULT 'America/Bahia' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinics_slug_unique" UNIQUE("slug"),
	CONSTRAINT "clinics_verification_prefix_unique" UNIQUE("verification_prefix"),
	CONSTRAINT "chk_clinics_slug_format" CHECK ("clinics"."slug" ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
	CONSTRAINT "chk_clinics_verification_prefix_format" CHECK ("clinics"."verification_prefix" ~ '^[A-Z]{2,4}$'),
	CONSTRAINT "chk_clinics_cep_format" CHECK ("clinics"."address_cep" IS NULL OR "clinics"."address_cep" ~ '^[0-9]{8}$')
);
--> statement-breakpoint

-- Clinic nº 1 copies the settings the admin saved, or else the values the PDFs print today.
-- The admin confirms them in Configurações.
INSERT INTO "clinics" (
  "id", "slug", "display_name", "legal_name", "cnpj", "cnes", "address_street", "address_number",
  "address_neighborhood", "address_cep", "address_uf", "city", "phone", "email", "verification_prefix"
)
SELECT '00000000-0000-7000-8000-000000000001'::uuid, 'clinica-chang', s."clinic_name", s."clinic_name", s."cnpj", s."cnes", s."address", NULL,
  NULL, NULL, NULL, s."city", s."phone", s."email", 'CC'
FROM "clinic_settings" s
WHERE s."id" = 'default'
UNION ALL
SELECT '00000000-0000-7000-8000-000000000001'::uuid, 'clinica-chang', 'Clínica Chang', 'Clínica Chang', '51.534.778/0001-11', NULL,
  'Rua Roque Reinaldo', '11', 'Ruy Falcão', '45890000', 'BA', 'Pau Brasil', NULL, NULL, 'CC'
WHERE NOT EXISTS (SELECT 1 FROM "clinic_settings" WHERE "id" = 'default');
--> statement-breakpoint
ALTER TABLE "user_roles" ADD COLUMN "clinic_id" uuid DEFAULT '00000000-0000-7000-8000-000000000001'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "professional_schedules" ADD COLUMN "clinic_id" uuid DEFAULT '00000000-0000-7000-8000-000000000001'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "professional_specialties" ADD COLUMN "clinic_id" uuid DEFAULT '00000000-0000-7000-8000-000000000001'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "professionals" ADD COLUMN "clinic_id" uuid DEFAULT '00000000-0000-7000-8000-000000000001'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "rooms" ADD COLUMN "clinic_id" uuid DEFAULT '00000000-0000-7000-8000-000000000001'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "specialties" ADD COLUMN "clinic_id" uuid DEFAULT '00000000-0000-7000-8000-000000000001'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "patient_allergies" ADD COLUMN "clinic_id" uuid DEFAULT '00000000-0000-7000-8000-000000000001'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "patient_conditions" ADD COLUMN "clinic_id" uuid DEFAULT '00000000-0000-7000-8000-000000000001'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "patients" ADD COLUMN "clinic_id" uuid DEFAULT '00000000-0000-7000-8000-000000000001'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "appointments" ADD COLUMN "clinic_id" uuid DEFAULT '00000000-0000-7000-8000-000000000001'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "encounters" ADD COLUMN "clinic_id" uuid DEFAULT '00000000-0000-7000-8000-000000000001'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "attachments" ADD COLUMN "clinic_id" uuid DEFAULT '00000000-0000-7000-8000-000000000001'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "clinical_document_files" ADD COLUMN "clinic_id" uuid DEFAULT '00000000-0000-7000-8000-000000000001'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "clinical_documents" ADD COLUMN "clinic_id" uuid DEFAULT '00000000-0000-7000-8000-000000000001'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "clinical_record_addendums" ADD COLUMN "clinic_id" uuid DEFAULT '00000000-0000-7000-8000-000000000001'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "clinical_records" ADD COLUMN "clinic_id" uuid DEFAULT '00000000-0000-7000-8000-000000000001'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "psychology_record_addendums" ADD COLUMN "clinic_id" uuid DEFAULT '00000000-0000-7000-8000-000000000001'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "psychology_records" ADD COLUMN "clinic_id" uuid DEFAULT '00000000-0000-7000-8000-000000000001'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD COLUMN "clinic_id" uuid DEFAULT '00000000-0000-7000-8000-000000000001'::uuid;--> statement-breakpoint
ALTER TABLE "clinical_templates" ADD COLUMN "clinic_id" uuid DEFAULT '00000000-0000-7000-8000-000000000001'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "consent_terms" ADD COLUMN "clinic_id" uuid DEFAULT '00000000-0000-7000-8000-000000000001'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "document_share_links" ADD COLUMN "clinic_id" uuid DEFAULT '00000000-0000-7000-8000-000000000001'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "exam_orders" ADD COLUMN "clinic_id" uuid DEFAULT '00000000-0000-7000-8000-000000000001'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "internal_referrals" ADD COLUMN "clinic_id" uuid DEFAULT '00000000-0000-7000-8000-000000000001'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "patient_medications" ADD COLUMN "clinic_id" uuid DEFAULT '00000000-0000-7000-8000-000000000001'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "patient_onboarding_links" ADD COLUMN "clinic_id" uuid DEFAULT '00000000-0000-7000-8000-000000000001'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "clinic_id" uuid DEFAULT '00000000-0000-7000-8000-000000000001'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "schedule_blocks" ADD COLUMN "clinic_id" uuid DEFAULT '00000000-0000-7000-8000-000000000001'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "service_prices" ADD COLUMN "clinic_id" uuid DEFAULT '00000000-0000-7000-8000-000000000001'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "tv_display_devices" ADD COLUMN "clinic_id" uuid DEFAULT '00000000-0000-7000-8000-000000000001'::uuid NOT NULL;--> statement-breakpoint
ALTER TABLE "patient_allergy_reports" ADD COLUMN "clinic_id" uuid DEFAULT '00000000-0000-7000-8000-000000000001'::uuid NOT NULL;--> statement-breakpoint
-- Scoped writes now land in their clinic; unscoped (not yet migrated) code keeps writing to nº 1.
ALTER TABLE "user_roles" ALTER COLUMN "clinic_id" SET DEFAULT COALESCE(app_current_clinic_id(), '00000000-0000-7000-8000-000000000001'::uuid);--> statement-breakpoint
ALTER TABLE "professional_schedules" ALTER COLUMN "clinic_id" SET DEFAULT COALESCE(app_current_clinic_id(), '00000000-0000-7000-8000-000000000001'::uuid);--> statement-breakpoint
ALTER TABLE "professional_specialties" ALTER COLUMN "clinic_id" SET DEFAULT COALESCE(app_current_clinic_id(), '00000000-0000-7000-8000-000000000001'::uuid);--> statement-breakpoint
ALTER TABLE "professionals" ALTER COLUMN "clinic_id" SET DEFAULT COALESCE(app_current_clinic_id(), '00000000-0000-7000-8000-000000000001'::uuid);--> statement-breakpoint
ALTER TABLE "rooms" ALTER COLUMN "clinic_id" SET DEFAULT COALESCE(app_current_clinic_id(), '00000000-0000-7000-8000-000000000001'::uuid);--> statement-breakpoint
ALTER TABLE "specialties" ALTER COLUMN "clinic_id" SET DEFAULT COALESCE(app_current_clinic_id(), '00000000-0000-7000-8000-000000000001'::uuid);--> statement-breakpoint
ALTER TABLE "patient_allergies" ALTER COLUMN "clinic_id" SET DEFAULT COALESCE(app_current_clinic_id(), '00000000-0000-7000-8000-000000000001'::uuid);--> statement-breakpoint
ALTER TABLE "patient_conditions" ALTER COLUMN "clinic_id" SET DEFAULT COALESCE(app_current_clinic_id(), '00000000-0000-7000-8000-000000000001'::uuid);--> statement-breakpoint
ALTER TABLE "patients" ALTER COLUMN "clinic_id" SET DEFAULT COALESCE(app_current_clinic_id(), '00000000-0000-7000-8000-000000000001'::uuid);--> statement-breakpoint
ALTER TABLE "appointments" ALTER COLUMN "clinic_id" SET DEFAULT COALESCE(app_current_clinic_id(), '00000000-0000-7000-8000-000000000001'::uuid);--> statement-breakpoint
ALTER TABLE "encounters" ALTER COLUMN "clinic_id" SET DEFAULT COALESCE(app_current_clinic_id(), '00000000-0000-7000-8000-000000000001'::uuid);--> statement-breakpoint
ALTER TABLE "attachments" ALTER COLUMN "clinic_id" SET DEFAULT COALESCE(app_current_clinic_id(), '00000000-0000-7000-8000-000000000001'::uuid);--> statement-breakpoint
ALTER TABLE "clinical_document_files" ALTER COLUMN "clinic_id" SET DEFAULT COALESCE(app_current_clinic_id(), '00000000-0000-7000-8000-000000000001'::uuid);--> statement-breakpoint
ALTER TABLE "clinical_documents" ALTER COLUMN "clinic_id" SET DEFAULT COALESCE(app_current_clinic_id(), '00000000-0000-7000-8000-000000000001'::uuid);--> statement-breakpoint
ALTER TABLE "clinical_record_addendums" ALTER COLUMN "clinic_id" SET DEFAULT COALESCE(app_current_clinic_id(), '00000000-0000-7000-8000-000000000001'::uuid);--> statement-breakpoint
ALTER TABLE "clinical_records" ALTER COLUMN "clinic_id" SET DEFAULT COALESCE(app_current_clinic_id(), '00000000-0000-7000-8000-000000000001'::uuid);--> statement-breakpoint
ALTER TABLE "psychology_record_addendums" ALTER COLUMN "clinic_id" SET DEFAULT COALESCE(app_current_clinic_id(), '00000000-0000-7000-8000-000000000001'::uuid);--> statement-breakpoint
ALTER TABLE "psychology_records" ALTER COLUMN "clinic_id" SET DEFAULT COALESCE(app_current_clinic_id(), '00000000-0000-7000-8000-000000000001'::uuid);--> statement-breakpoint
ALTER TABLE "audit_logs" ALTER COLUMN "clinic_id" SET DEFAULT COALESCE(app_current_clinic_id(), '00000000-0000-7000-8000-000000000001'::uuid);--> statement-breakpoint
ALTER TABLE "clinical_templates" ALTER COLUMN "clinic_id" SET DEFAULT COALESCE(app_current_clinic_id(), '00000000-0000-7000-8000-000000000001'::uuid);--> statement-breakpoint
ALTER TABLE "consent_terms" ALTER COLUMN "clinic_id" SET DEFAULT COALESCE(app_current_clinic_id(), '00000000-0000-7000-8000-000000000001'::uuid);--> statement-breakpoint
ALTER TABLE "document_share_links" ALTER COLUMN "clinic_id" SET DEFAULT COALESCE(app_current_clinic_id(), '00000000-0000-7000-8000-000000000001'::uuid);--> statement-breakpoint
ALTER TABLE "exam_orders" ALTER COLUMN "clinic_id" SET DEFAULT COALESCE(app_current_clinic_id(), '00000000-0000-7000-8000-000000000001'::uuid);--> statement-breakpoint
ALTER TABLE "internal_referrals" ALTER COLUMN "clinic_id" SET DEFAULT COALESCE(app_current_clinic_id(), '00000000-0000-7000-8000-000000000001'::uuid);--> statement-breakpoint
ALTER TABLE "patient_medications" ALTER COLUMN "clinic_id" SET DEFAULT COALESCE(app_current_clinic_id(), '00000000-0000-7000-8000-000000000001'::uuid);--> statement-breakpoint
ALTER TABLE "patient_onboarding_links" ALTER COLUMN "clinic_id" SET DEFAULT COALESCE(app_current_clinic_id(), '00000000-0000-7000-8000-000000000001'::uuid);--> statement-breakpoint
ALTER TABLE "payments" ALTER COLUMN "clinic_id" SET DEFAULT COALESCE(app_current_clinic_id(), '00000000-0000-7000-8000-000000000001'::uuid);--> statement-breakpoint
ALTER TABLE "schedule_blocks" ALTER COLUMN "clinic_id" SET DEFAULT COALESCE(app_current_clinic_id(), '00000000-0000-7000-8000-000000000001'::uuid);--> statement-breakpoint
ALTER TABLE "service_prices" ALTER COLUMN "clinic_id" SET DEFAULT COALESCE(app_current_clinic_id(), '00000000-0000-7000-8000-000000000001'::uuid);--> statement-breakpoint
ALTER TABLE "tv_display_devices" ALTER COLUMN "clinic_id" SET DEFAULT COALESCE(app_current_clinic_id(), '00000000-0000-7000-8000-000000000001'::uuid);--> statement-breakpoint
ALTER TABLE "patient_allergy_reports" ALTER COLUMN "clinic_id" SET DEFAULT COALESCE(app_current_clinic_id(), '00000000-0000-7000-8000-000000000001'::uuid);--> statement-breakpoint
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "professional_schedules" ADD CONSTRAINT "professional_schedules_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "professional_specialties" ADD CONSTRAINT "professional_specialties_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "professionals" ADD CONSTRAINT "professionals_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "specialties" ADD CONSTRAINT "specialties_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_allergies" ADD CONSTRAINT "patient_allergies_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_conditions" ADD CONSTRAINT "patient_conditions_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patients" ADD CONSTRAINT "patients_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "encounters" ADD CONSTRAINT "encounters_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_document_files" ADD CONSTRAINT "clinical_document_files_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_documents" ADD CONSTRAINT "clinical_documents_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_record_addendums" ADD CONSTRAINT "clinical_record_addendums_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_records" ADD CONSTRAINT "clinical_records_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "psychology_record_addendums" ADD CONSTRAINT "psychology_record_addendums_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "psychology_records" ADD CONSTRAINT "psychology_records_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_templates" ADD CONSTRAINT "clinical_templates_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "consent_terms" ADD CONSTRAINT "consent_terms_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_share_links" ADD CONSTRAINT "document_share_links_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exam_orders" ADD CONSTRAINT "exam_orders_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "internal_referrals" ADD CONSTRAINT "internal_referrals_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_medications" ADD CONSTRAINT "patient_medications_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_onboarding_links" ADD CONSTRAINT "patient_onboarding_links_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_blocks" ADD CONSTRAINT "schedule_blocks_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "service_prices" ADD CONSTRAINT "service_prices_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "tv_display_devices" ADD CONSTRAINT "tv_display_devices_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_allergy_reports" ADD CONSTRAINT "patient_allergy_reports_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_user_roles_clinic_user_role" ON "user_roles" USING btree ("clinic_id","user_id","role");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_professionals_clinic_user" ON "professionals" USING btree ("clinic_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_professionals_clinic_council" ON "professionals" USING btree ("clinic_id","council_type","council_number","council_uf");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_rooms_clinic_code" ON "rooms" USING btree ("clinic_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_specialties_clinic_code" ON "specialties" USING btree ("clinic_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_patients_clinic_cpf" ON "patients" USING btree ("clinic_id","cpf") WHERE "patients"."cpf" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_patients_clinic_cns" ON "patients" USING btree ("clinic_id","cns") WHERE "patients"."cns" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_audit_clinic_time" ON "audit_logs" USING btree ("clinic_id","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_payments_clinic_receipt_number" ON "payments" USING btree ("clinic_id","receipt_number");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_service_prices_clinic_name" ON "service_prices" USING btree ("clinic_id","name");