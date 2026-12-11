CREATE TABLE "document_issuance_requests" (
	"id" uuid PRIMARY KEY NOT NULL,
	"clinic_id" uuid DEFAULT app_current_clinic_id() NOT NULL,
	"idempotency_key" uuid NOT NULL,
	"requested_by_user_id" uuid NOT NULL,
	"encounter_id" uuid NOT NULL,
	"request_sha256" varchar(64) NOT NULL,
	"document_ids" uuid[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_document_issuance_requests_clinic_id_id" UNIQUE("clinic_id","id"),
	CONSTRAINT "uq_document_issuance_requests_key" UNIQUE("clinic_id","idempotency_key")
);
--> statement-breakpoint
ALTER TABLE "document_issuance_requests" ADD CONSTRAINT "document_issuance_requests_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_issuance_requests" ADD CONSTRAINT "document_issuance_requests_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_issuance_requests" ADD CONSTRAINT "fk_document_issuance_requests_encounter_id" FOREIGN KEY ("clinic_id","encounter_id") REFERENCES "public"."encounters"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint

-- Custom SQL (I1, spec 03 review): a clinic table like any other, with the canonical policies.
CALL enable_tenant_isolation('document_issuance_requests');
--> statement-breakpoint

-- Append-only: a request is accepted once and replayed, never changed (CODING_STANDARDS §3.2, §3.3).
CREATE TRIGGER trg_document_issuance_requests_append_only
  BEFORE UPDATE OR DELETE ON document_issuance_requests
  FOR EACH ROW
  EXECUTE FUNCTION prevent_append_only_mutation();
--> statement-breakpoint
CREATE TRIGGER trg_document_issuance_requests_no_truncate
  BEFORE TRUNCATE ON document_issuance_requests
  FOR EACH STATEMENT
  EXECUTE FUNCTION prevent_append_only_mutation();
--> statement-breakpoint

-- Least privilege (0033): listed in src/test/app-role-privileges.ts.
GRANT SELECT, INSERT ON document_issuance_requests TO clinica_chang_app;
