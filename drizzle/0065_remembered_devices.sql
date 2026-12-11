-- auth/01: "Lembrar este dispositivo por 30 dias". A remembered browser skips the second factor at
-- login; only the SHA-256 of its cookie token is stored. Changing the account's password, e-mail or
-- MFA secret, or deactivating it, forgets all its devices (trigger below).
-- Deploy: none. New empty table; the trigger on users takes a brief SHARE ROW EXCLUSIVE lock on it.
CREATE TABLE "user_remembered_devices" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" char(64) NOT NULL,
	"label" varchar(120) NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_remembered_devices_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
ALTER TABLE "user_remembered_devices" ADD CONSTRAINT "user_remembered_devices_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_user_remembered_devices_user_id" ON "user_remembered_devices" USING btree ("user_id");--> statement-breakpoint

-- Custom SQL: every path that changes these columns (self-service, admin UI, clinic-admin CLI)
-- forgets the account's remembered devices, in the same transaction as the change.
CREATE OR REPLACE FUNCTION forget_remembered_devices_of_changed_account()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  DELETE FROM user_remembered_devices WHERE user_id = NEW.id;
  RETURN NULL;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_users_forget_remembered_devices
  AFTER UPDATE OF password_hash, email, mfa_enabled, mfa_secret_enc, is_active ON users
  FOR EACH ROW
  WHEN (
    OLD.password_hash IS DISTINCT FROM NEW.password_hash
    OR OLD.email IS DISTINCT FROM NEW.email
    OR OLD.mfa_enabled IS DISTINCT FROM NEW.mfa_enabled
    OR OLD.mfa_secret_enc IS DISTINCT FROM NEW.mfa_secret_enc
    OR (OLD.is_active AND NOT NEW.is_active)
  )
  EXECUTE FUNCTION forget_remembered_devices_of_changed_account();
--> statement-breakpoint

-- Least privilege (0033): listed in src/test/app-role-privileges.ts.
GRANT SELECT, INSERT, UPDATE, DELETE ON user_remembered_devices TO clinica_chang_app;
