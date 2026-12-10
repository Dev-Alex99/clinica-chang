-- Custom SQL migration: contract step of multi-tenancy, the policy half (spec 02, ticket 09, D4).
-- The tenant policy loses its "no scope sees everything" escape: without app.clinic_id every clinic
-- table shows zero rows and accepts no writes. FORCE ROW LEVEL SECURITY also binds the table owner,
-- so only a superuser or BYPASSRLS role (the migration role, and the SECURITY DEFINER locators it
-- owns) still sees across clinics. Only catalog changes: no row is touched.

-- Same signature as in 0020, so every caller keeps working; only the policy text changes, and the
-- table is forced. The classification test compares every clinic table with this exact text.
CREATE OR REPLACE PROCEDURE enable_tenant_isolation(target regclass, open_rows boolean DEFAULT true)
LANGUAGE plpgsql
AS $$
BEGIN
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', target);
  EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', target);
  EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %s', target);
  EXECUTE format(
    'CREATE POLICY tenant_isolation ON %s AS RESTRICTIVE FOR ALL'
    ' USING (clinic_id = (SELECT app_current_clinic_id()))'
    ' WITH CHECK (clinic_id = (SELECT app_current_clinic_id()))',
    target
  );
  EXECUTE format('DROP POLICY IF EXISTS tenant_rows ON %s', target);
  IF open_rows THEN
    EXECUTE format('CREATE POLICY tenant_rows ON %s FOR ALL USING (true) WITH CHECK (true)', target);
  END IF;
END;
$$;
--> statement-breakpoint

-- Re-applies the procedure to every clinic table (those with the expand-mode tenant_isolation
-- policy). Tables without tenant_rows are the psychology tables, whose owner policy stays the only
-- permissive one: clinic AND psychologist.
DO $$
DECLARE
  clinic_table record;
BEGIN
  FOR clinic_table IN
    SELECT c.oid::regclass AS target,
           EXISTS (SELECT 1 FROM pg_policy o WHERE o.polrelid = c.oid AND o.polname = 'tenant_rows') AS open_rows
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    JOIN pg_policy p ON p.polrelid = c.oid AND p.polname = 'tenant_isolation'
    WHERE n.nspname = 'public' AND c.relname <> 'audit_logs'
    ORDER BY c.relname
  LOOP
    CALL enable_tenant_isolation(clinic_table.target, clinic_table.open_rows);
  END LOOP;
END;
$$;
--> statement-breakpoint

-- audit_logs: a clinic sees its own events; without a scope only platform events (clinic_id NULL),
-- such as logins, are visible and writable.
ALTER TABLE audit_logs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY tenant_isolation ON audit_logs;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON audit_logs AS RESTRICTIVE FOR ALL
  USING (clinic_id IS NOT DISTINCT FROM (SELECT app_current_clinic_id()))
  WITH CHECK (clinic_id IS NOT DISTINCT FROM (SELECT app_current_clinic_id()));
--> statement-breakpoint

-- clinics: a scope reads (and its admins update) only its own clinic; no scope reads none. Login and
-- the clinic picker go through list_user_clinics, which is SECURITY DEFINER.
ALTER TABLE clinics FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DROP POLICY clinic_self ON clinics;
--> statement-breakpoint
CREATE POLICY clinic_self ON clinics FOR ALL
  USING (id = (SELECT app_current_clinic_id()))
  WITH CHECK (id = (SELECT app_current_clinic_id()));
--> statement-breakpoint

-- Ownership metadata of a psychology record: only inside the current clinic, and nothing without one.
CREATE OR REPLACE FUNCTION psychology_record_ownership(target_record_id uuid)
RETURNS TABLE (patient_id uuid, psychologist_id uuid, status text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT r.patient_id, r.psychologist_id, r.status::text
  FROM psychology_records r
  WHERE r.id = target_record_id
    AND r.clinic_id = (SELECT app_current_clinic_id());
$$;
--> statement-breakpoint

-- The TV locator's parameter had the generic name token_hash. It does not collide with a column
-- today, but a parameter shadowed by a column matches every row (see 0027), so it gets the same
-- target_ prefix as the other locators. A parameter cannot be renamed in place.
DROP FUNCTION locate_clinic_by_tv_device_token(bpchar);
--> statement-breakpoint
CREATE FUNCTION locate_clinic_by_tv_device_token(target_token_hash bpchar)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT d.clinic_id
  FROM tv_display_devices d
  JOIN clinics c ON c.id = d.clinic_id
  WHERE d.device_token_hash = target_token_hash
    AND c.status = 'ACTIVE';
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION locate_clinic_by_tv_device_token(bpchar) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION locate_clinic_by_tv_device_token(bpchar) TO clinica_chang_app;
