CREATE TYPE "public"."allergy_report_source" AS ENUM('ONBOARDING');--> statement-breakpoint
CREATE TYPE "public"."allergy_report_status" AS ENUM('PENDING_REVIEW', 'CONFIRMED', 'DISMISSED');--> statement-breakpoint
CREATE TABLE "patient_allergy_reports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"patient_id" uuid NOT NULL,
	"source" "allergy_report_source" NOT NULL,
	"onboarding_link_id" uuid,
	"reported_text" text NOT NULL,
	"reported_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" "allergy_report_status" DEFAULT 'PENDING_REVIEW' NOT NULL,
	"reviewed_by_professional_id" uuid,
	"reviewed_at" timestamp with time zone,
	"dismiss_reason" text,
	"confirmed_allergy_ids" uuid[],
	CONSTRAINT "chk_patient_allergy_reports_onboarding_link" CHECK ("patient_allergy_reports"."source" <> 'ONBOARDING' OR "patient_allergy_reports"."onboarding_link_id" IS NOT NULL),
	CONSTRAINT "chk_patient_allergy_reports_review_state" CHECK ((
        "patient_allergy_reports"."status" = 'PENDING_REVIEW'
        AND "patient_allergy_reports"."reviewed_by_professional_id" IS NULL
        AND "patient_allergy_reports"."reviewed_at" IS NULL
        AND "patient_allergy_reports"."dismiss_reason" IS NULL
        AND "patient_allergy_reports"."confirmed_allergy_ids" IS NULL
      ) OR (
        "patient_allergy_reports"."status" = 'CONFIRMED'
        AND "patient_allergy_reports"."reviewed_by_professional_id" IS NOT NULL
        AND "patient_allergy_reports"."reviewed_at" IS NOT NULL
        AND "patient_allergy_reports"."dismiss_reason" IS NULL
        AND cardinality("patient_allergy_reports"."confirmed_allergy_ids") > 0
      ) OR (
        "patient_allergy_reports"."status" = 'DISMISSED'
        AND "patient_allergy_reports"."reviewed_by_professional_id" IS NOT NULL
        AND "patient_allergy_reports"."reviewed_at" IS NOT NULL
        AND "patient_allergy_reports"."dismiss_reason" IS NOT NULL
        AND "patient_allergy_reports"."confirmed_allergy_ids" IS NULL
      ))
);
--> statement-breakpoint
ALTER TABLE "patient_allergy_reports" ADD CONSTRAINT "patient_allergy_reports_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_allergy_reports" ADD CONSTRAINT "patient_allergy_reports_onboarding_link_id_patient_onboarding_links_id_fk" FOREIGN KEY ("onboarding_link_id") REFERENCES "public"."patient_onboarding_links"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_allergy_reports" ADD CONSTRAINT "patient_allergy_reports_reviewed_by_professional_id_professionals_id_fk" FOREIGN KEY ("reviewed_by_professional_id") REFERENCES "public"."professionals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_patient_allergy_reports_pending" ON "patient_allergy_reports" USING btree ("patient_id") WHERE "patient_allergy_reports"."status" = 'PENDING_REVIEW';--> statement-breakpoint

-- Custom SQL: a patient-reported allergy is reviewed exactly once (spec 01, A1). The only permitted
-- change is PENDING_REVIEW -> CONFIRMED | DISMISSED, touching only the review columns.
CREATE OR REPLACE FUNCTION enforce_allergy_report_single_review()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'UPDATE'
    AND OLD.status = 'PENDING_REVIEW'
    AND NEW.status IN ('CONFIRMED', 'DISMISSED')
    AND (to_jsonb(NEW) - 'status' - 'reviewed_by_professional_id' - 'reviewed_at' - 'dismiss_reason' - 'confirmed_allergy_ids')
      = (to_jsonb(OLD) - 'status' - 'reviewed_by_professional_id' - 'reviewed_at' - 'dismiss_reason' - 'confirmed_allergy_ids')
  THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Patient allergy report (id=%) allows only one review out of PENDING_REVIEW', OLD.id
    USING ERRCODE = '42501';
END;
$$;
--> statement-breakpoint

DROP TRIGGER IF EXISTS trg_patient_allergy_reports_single_review ON patient_allergy_reports;
--> statement-breakpoint

CREATE TRIGGER trg_patient_allergy_reports_single_review
  BEFORE UPDATE OR DELETE ON patient_allergy_reports
  FOR EACH ROW
  EXECUTE FUNCTION enforce_allergy_report_single_review();
--> statement-breakpoint

DROP TRIGGER IF EXISTS trg_patient_allergy_reports_no_truncate ON patient_allergy_reports;
--> statement-breakpoint

CREATE TRIGGER trg_patient_allergy_reports_no_truncate
  BEFORE TRUNCATE ON patient_allergy_reports
  FOR EACH STATEMENT
  EXECUTE FUNCTION prevent_append_only_mutation();
--> statement-breakpoint

-- 0009 grants UPDATE/DELETE on every new table by default; reports are reviewed, never deleted.
REVOKE DELETE ON patient_allergy_reports FROM clinica_chang_app;
