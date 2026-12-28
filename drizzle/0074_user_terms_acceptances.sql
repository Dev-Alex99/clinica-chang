-- docs/legal ticket 6 (2026-12-28): append-only acceptance log for Platform Terms of Use per
-- account and terms version (global/platform table). Existing accounts without a row for the
-- current version are prompted to accept on next login or request.
-- Deploy: none. New empty global table, append-only triggers and least-privilege grants.
CREATE TABLE "user_terms_acceptances" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"terms_version" text NOT NULL,
	"accepted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ip_address" text,
	"user_agent" text,
	CONSTRAINT "uq_user_terms_acceptances_user_version" UNIQUE("user_id","terms_version")
);
--> statement-breakpoint
ALTER TABLE "user_terms_acceptances" ADD CONSTRAINT "user_terms_acceptances_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_user_terms_acceptances_user_id" ON "user_terms_acceptances" USING btree ("user_id");
--> statement-breakpoint

-- Append-only: legal proof of acceptance may never be altered or deleted.
CREATE TRIGGER trg_user_terms_acceptances_append_only
  BEFORE UPDATE OR DELETE ON user_terms_acceptances
  FOR EACH ROW
  EXECUTE FUNCTION prevent_append_only_mutation();
--> statement-breakpoint
CREATE TRIGGER trg_user_terms_acceptances_no_truncate
  BEFORE TRUNCATE ON user_terms_acceptances
  FOR EACH STATEMENT
  EXECUTE FUNCTION prevent_append_only_mutation();
--> statement-breakpoint

-- Least privilege (0033): listed in src/test/app-role-privileges.ts.
GRANT SELECT, INSERT ON user_terms_acceptances TO clinica_chang_app;
