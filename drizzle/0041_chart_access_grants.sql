CREATE TYPE "public"."chart_access_reason" AS ENUM('CONTINUITY_OF_CARE', 'EXAM_RESULT_REVIEW', 'PATIENT_REQUEST', 'CARE_COORDINATION', 'OTHER');--> statement-breakpoint
CREATE TABLE "chart_access_grants" (
	"id" uuid PRIMARY KEY NOT NULL,
	"clinic_id" uuid DEFAULT app_current_clinic_id() NOT NULL,
	"user_id" uuid NOT NULL,
	"professional_id" uuid NOT NULL,
	"patient_id" uuid NOT NULL,
	"reason_code" chart_access_reason NOT NULL,
	"reason_note" varchar(200),
	"granted_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	CONSTRAINT "uq_chart_access_grants_clinic_id_id" UNIQUE("clinic_id","id"),
	CONSTRAINT "chk_chart_access_grants_other_needs_note" CHECK ("chart_access_grants"."reason_code" <> 'OTHER' OR coalesce(length(btrim("chart_access_grants"."reason_note")), 0) > 0),
	CONSTRAINT "chk_chart_access_grants_expiry" CHECK ("chart_access_grants"."expires_at" > "chart_access_grants"."granted_at")
);
--> statement-breakpoint
ALTER TABLE "chart_access_grants" ADD CONSTRAINT "chart_access_grants_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chart_access_grants" ADD CONSTRAINT "chart_access_grants_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chart_access_grants" ADD CONSTRAINT "fk_chart_access_grants_professional_id" FOREIGN KEY ("clinic_id","professional_id") REFERENCES "public"."professionals"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "chart_access_grants" ADD CONSTRAINT "fk_chart_access_grants_patient_id" FOREIGN KEY ("clinic_id","patient_id") REFERENCES "public"."patients"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_chart_access_grants_lookup" ON "chart_access_grants" USING btree ("clinic_id","user_id","patient_id","expires_at");--> statement-breakpoint

-- Custom SQL (spec 03, ticket 09): a clinic table like any other, with the canonical policies.
CALL enable_tenant_isolation('chart_access_grants');
--> statement-breakpoint

-- Append-only: a new reason is a new row (CODING_STANDARDS §3.2, §3.3).
CREATE TRIGGER trg_chart_access_grants_append_only
  BEFORE UPDATE OR DELETE ON chart_access_grants
  FOR EACH ROW
  EXECUTE FUNCTION prevent_append_only_mutation();
--> statement-breakpoint
CREATE TRIGGER trg_chart_access_grants_no_truncate
  BEFORE TRUNCATE ON chart_access_grants
  FOR EACH STATEMENT
  EXECUTE FUNCTION prevent_append_only_mutation();
--> statement-breakpoint

-- Least privilege (0033): listed in src/test/app-role-privileges.ts.
GRANT SELECT, INSERT ON chart_access_grants TO clinica_chang_app;
