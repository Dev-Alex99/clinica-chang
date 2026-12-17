-- docs/legal tickets 1-4 (2026-12-16): proof of the patient's acknowledgement of the clinic's
-- privacy notice and of each optional consent (append-only, LGPD art. 8 §§2 and 5), the clinic's
-- encarregado (DPO) contact, and the locators of the public per-clinic privacy notice page.
-- No row is created for existing patients: without a record they show "sem registro".
-- Deploy: none. New empty table, three nullable columns on the small clinics table (catalog only)
-- and new functions.
CREATE TYPE "public"."privacy_declarant" AS ENUM('PATIENT', 'GUARDIAN');--> statement-breakpoint
CREATE TYPE "public"."privacy_record_action" AS ENUM('ACKNOWLEDGED', 'GRANTED', 'REVOKED');--> statement-breakpoint
CREATE TYPE "public"."privacy_record_channel" AS ENUM('ONBOARDING_LINK', 'RECEPTION');--> statement-breakpoint
CREATE TYPE "public"."privacy_record_subject" AS ENUM('PRIVACY_NOTICE', 'REMINDERS', 'IMAGE_USE');--> statement-breakpoint
CREATE TABLE "patient_privacy_records" (
	"id" uuid PRIMARY KEY NOT NULL,
	"clinic_id" uuid DEFAULT app_current_clinic_id() NOT NULL,
	"patient_id" uuid NOT NULL,
	"subject" "privacy_record_subject" NOT NULL,
	"action" "privacy_record_action" NOT NULL,
	"text_version" varchar(40) NOT NULL,
	"channel" "privacy_record_channel" NOT NULL,
	"declarant" "privacy_declarant" NOT NULL,
	"recorded_by_user_id" uuid,
	"onboarding_link_id" uuid,
	"ip_address" "inet",
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_patient_privacy_records_action" CHECK (("patient_privacy_records"."subject" = 'PRIVACY_NOTICE') = ("patient_privacy_records"."action" = 'ACKNOWLEDGED')),
	CONSTRAINT "chk_patient_privacy_records_channel" CHECK ((
        "patient_privacy_records"."channel" = 'ONBOARDING_LINK'
        AND "patient_privacy_records"."onboarding_link_id" IS NOT NULL
        AND "patient_privacy_records"."recorded_by_user_id" IS NULL
      ) OR (
        "patient_privacy_records"."channel" = 'RECEPTION'
        AND "patient_privacy_records"."onboarding_link_id" IS NULL
        AND "patient_privacy_records"."recorded_by_user_id" IS NOT NULL
        AND "patient_privacy_records"."ip_address" IS NULL
      ))
);
--> statement-breakpoint
ALTER TABLE "clinics" ADD COLUMN "dpo_name" varchar(160);--> statement-breakpoint
ALTER TABLE "clinics" ADD COLUMN "dpo_email" varchar(160);--> statement-breakpoint
ALTER TABLE "clinics" ADD COLUMN "dpo_phone" varchar(40);--> statement-breakpoint
ALTER TABLE "patient_privacy_records" ADD CONSTRAINT "patient_privacy_records_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_privacy_records" ADD CONSTRAINT "patient_privacy_records_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_privacy_records" ADD CONSTRAINT "fk_patient_privacy_records_patient_id" FOREIGN KEY ("clinic_id","patient_id") REFERENCES "public"."patients"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_privacy_records" ADD CONSTRAINT "fk_patient_privacy_records_onboarding_link_id" FOREIGN KEY ("clinic_id","onboarding_link_id") REFERENCES "public"."patient_onboarding_links"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_patient_privacy_records_patient" ON "patient_privacy_records" USING btree ("clinic_id","patient_id","subject","recorded_at");

--> statement-breakpoint

-- Custom SQL: a clinic table like any other, with the canonical policies.
CALL enable_tenant_isolation('patient_privacy_records');
--> statement-breakpoint

-- Append-only: a revocation is a new row, never an UPDATE or DELETE (LGPD art. 8 §5).
CREATE TRIGGER trg_patient_privacy_records_append_only
  BEFORE UPDATE OR DELETE ON patient_privacy_records
  FOR EACH ROW
  EXECUTE FUNCTION prevent_append_only_mutation();
--> statement-breakpoint
CREATE TRIGGER trg_patient_privacy_records_no_truncate
  BEFORE TRUNCATE ON patient_privacy_records
  FOR EACH STATEMENT
  EXECUTE FUNCTION prevent_append_only_mutation();
--> statement-breakpoint

-- Least privilege (0033): listed in src/test/app-role-privileges.ts.
GRANT SELECT, INSERT ON patient_privacy_records TO clinica_chang_app;
--> statement-breakpoint

-- The public privacy notice (/privacidade/<slug>) has no session: this locator maps a clinic's
-- public slug to its id, only while the clinic is ACTIVE, as the token locators do (0027). The
-- page then reads the clinic's own row in that clinic's TenantScope.
CREATE FUNCTION locate_clinic_by_slug(target_slug text)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT c.id
  FROM clinics c
  WHERE c.slug = target_slug
    AND c.status = 'ACTIVE';
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION locate_clinic_by_slug(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION locate_clinic_by_slug(text) TO clinica_chang_app;
--> statement-breakpoint

-- The index of the public notices (/privacidade, linked from the login page): only the slug and
-- the public name of each ACTIVE clinic, the same data its own notice page shows.
CREATE FUNCTION list_public_privacy_notices()
RETURNS TABLE (slug text, display_name text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT c.slug::text, c.display_name
  FROM clinics c
  WHERE c.status = 'ACTIVE'
  ORDER BY c.display_name, c.slug;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION list_public_privacy_notices() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION list_public_privacy_notices() TO clinica_chang_app;
