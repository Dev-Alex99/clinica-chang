-- docs/legal ticket 5 (2026-12-28): LGPD Art. 18 data subject requests workflow with 15-day
-- Art. 19 II statutory deadline, RLS tenant isolation, and delete-prevention triggers for audit
-- trail retention.
-- Deploy: none. New empty table, two new enums, and triggers on the new table only.
CREATE TYPE "public"."data_subject_request_status" AS ENUM('OPEN', 'IN_PROGRESS', 'FULFILLED', 'DENIED');--> statement-breakpoint
CREATE TYPE "public"."data_subject_right_type" AS ENUM('CONFIRMATION_ACCESS', 'CORRECTION', 'ANONYMIZATION_BLOCK_DELETION', 'PORTABILITY', 'DELETION_CONSENT', 'SHARING_INFO', 'CONSENT_REVOCATION', 'OTHER');--> statement-breakpoint
CREATE TABLE "data_subject_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"clinic_id" uuid DEFAULT app_current_clinic_id() NOT NULL,
	"patient_id" uuid NOT NULL,
	"right_type" "data_subject_right_type" NOT NULL,
	"status" "data_subject_request_status" DEFAULT 'OPEN' NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"due_at" timestamp with time zone DEFAULT now() + interval '15 days' NOT NULL,
	"identity_verified_at" timestamp with time zone,
	"identity_verification_method" varchar(240),
	"request_notes" text,
	"response_summary" text,
	"responded_at" timestamp with time zone,
	"created_by_user_id" uuid NOT NULL,
	"handled_by_user_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_data_subject_requests_due_after_requested" CHECK ("data_subject_requests"."due_at" >= "data_subject_requests"."requested_at"),
	CONSTRAINT "chk_data_subject_requests_identity_pair" CHECK (("data_subject_requests"."identity_verified_at" IS NULL) = ("data_subject_requests"."identity_verification_method" IS NULL)),
	CONSTRAINT "chk_data_subject_requests_closed_state" CHECK ((
        "data_subject_requests"."status" IN ('OPEN', 'IN_PROGRESS')
        AND "data_subject_requests"."responded_at" IS NULL
      ) OR (
        "data_subject_requests"."status" IN ('FULFILLED', 'DENIED')
        AND "data_subject_requests"."identity_verified_at" IS NOT NULL
        AND "data_subject_requests"."identity_verification_method" IS NOT NULL
        AND "data_subject_requests"."response_summary" IS NOT NULL
        AND length(btrim("data_subject_requests"."response_summary")) > 0
        AND "data_subject_requests"."responded_at" IS NOT NULL
        AND "data_subject_requests"."handled_by_user_id" IS NOT NULL
      ))
);
--> statement-breakpoint
ALTER TABLE "data_subject_requests" ADD CONSTRAINT "data_subject_requests_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_subject_requests" ADD CONSTRAINT "data_subject_requests_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_subject_requests" ADD CONSTRAINT "data_subject_requests_handled_by_user_id_users_id_fk" FOREIGN KEY ("handled_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "data_subject_requests" ADD CONSTRAINT "fk_data_subject_requests_patient_id" FOREIGN KEY ("clinic_id","patient_id") REFERENCES "public"."patients"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_data_subject_requests_clinic_status_due" ON "data_subject_requests" USING btree ("clinic_id","status","due_at");--> statement-breakpoint
CREATE INDEX "idx_data_subject_requests_clinic_patient" ON "data_subject_requests" USING btree ("clinic_id","patient_id","requested_at");
--> statement-breakpoint

-- Custom SQL: tenant isolation with canonical RLS policies.
CALL enable_tenant_isolation('data_subject_requests');
--> statement-breakpoint

-- Retain LGPD data subject request trail: status updates are allowed and audited, physical DELETE
-- and TRUNCATE are prohibited by trigger.
CREATE TRIGGER trg_data_subject_requests_no_delete
  BEFORE DELETE ON data_subject_requests
  FOR EACH ROW
  EXECUTE FUNCTION prevent_append_only_mutation();
--> statement-breakpoint
CREATE TRIGGER trg_data_subject_requests_no_truncate
  BEFORE TRUNCATE ON data_subject_requests
  FOR EACH STATEMENT
  EXECUTE FUNCTION prevent_append_only_mutation();
--> statement-breakpoint

-- Least privilege (0033): listed in src/test/app-role-privileges.ts (no DELETE grant).
GRANT SELECT, INSERT, UPDATE ON data_subject_requests TO clinica_chang_app;