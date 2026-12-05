-- Custom SQL migration: least-privilege application role and Row-Level Security
-- for the isolated psychology tables (Res. CFP nº 001/2009, LGPD).
-- Migrations run as the schema owner; the application connects as clinica_chang_app.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'clinica_chang_app') THEN
    CREATE ROLE clinica_chang_app NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
EXCEPTION
  -- Roles are cluster-wide: another database may create it concurrently.
  WHEN duplicate_object OR unique_violation THEN NULL;
END;
$$;
--> statement-breakpoint

GRANT USAGE ON SCHEMA public TO clinica_chang_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO clinica_chang_app;
--> statement-breakpoint
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO clinica_chang_app;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO clinica_chang_app;
--> statement-breakpoint
ALTER DEFAULT PRIVILEGES IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO clinica_chang_app;
--> statement-breakpoint

-- Append-only tables: the application never needs to change existing rows.
REVOKE UPDATE, DELETE ON audit_logs, clinical_record_addendums, psychology_record_addendums
  FROM clinica_chang_app;
--> statement-breakpoint

ALTER TABLE psychology_records ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE psychology_record_addendums ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint

-- Rows are visible only inside a transaction scoped to their psychologist
-- through set_config('app.psychologist_id', ..., true). No scope means no rows.
CREATE POLICY psychology_records_owner ON psychology_records
  USING (psychologist_id = NULLIF(current_setting('app.psychologist_id', true), '')::uuid)
  WITH CHECK (psychologist_id = NULLIF(current_setting('app.psychologist_id', true), '')::uuid);
--> statement-breakpoint

CREATE POLICY psychology_record_addendums_owner ON psychology_record_addendums
  USING (psychologist_id = NULLIF(current_setting('app.psychologist_id', true), '')::uuid)
  WITH CHECK (
    psychologist_id = NULLIF(current_setting('app.psychologist_id', true), '')::uuid
    AND EXISTS (SELECT 1 FROM psychology_records r WHERE r.id = psychology_record_id)
  );
--> statement-breakpoint

-- Ownership metadata only (never content), so the service can answer 403 and audit
-- ACCESS_DENIED instead of reporting another psychologist's record as missing.
CREATE FUNCTION psychology_record_ownership(target_record_id uuid)
RETURNS TABLE (patient_id uuid, psychologist_id uuid, status text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT r.patient_id, r.psychologist_id, r.status::text
  FROM psychology_records r
  WHERE r.id = target_record_id;
$$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION psychology_record_ownership(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION psychology_record_ownership(uuid) TO clinica_chang_app;
--> statement-breakpoint

-- The retention guard must see every psychology record regardless of the caller's scope.
ALTER FUNCTION prevent_patient_deletion_with_records() SECURITY DEFINER SET search_path = public, pg_temp;
