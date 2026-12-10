-- Custom SQL migration: Row-Level Security per clinic, expand (legacy) mode. Spec 02, ticket 01.
-- With app.clinic_id set (TenantScope) only that clinic's rows are visible or writable. Without it
-- every row stays visible, as before multi-tenancy, so code that is not migrated yet keeps working.
-- The contract (ticket 09) drops the "IS NULL" escape. Migrations run as the schema owner, which
-- bypasses RLS; the application role clinica_chang_app does not.

-- Gives a clinic table the canonical tenant policies; the classification test compares every clinic
-- table with this exact text. `open_rows => false` keeps the table's own permissive policies (the
-- psychology owner policy), so the result is clinic AND owner.
CREATE PROCEDURE enable_tenant_isolation(target regclass, open_rows boolean DEFAULT true)
LANGUAGE plpgsql
AS $$
BEGIN
  EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', target);
  EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %s', target);
  EXECUTE format(
    'CREATE POLICY tenant_isolation ON %s AS RESTRICTIVE FOR ALL'
    ' USING ((SELECT app_current_clinic_id()) IS NULL OR clinic_id = (SELECT app_current_clinic_id()))'
    ' WITH CHECK ((SELECT app_current_clinic_id()) IS NULL OR clinic_id = (SELECT app_current_clinic_id()))',
    target
  );
  EXECUTE format('DROP POLICY IF EXISTS tenant_rows ON %s', target);
  IF open_rows THEN
    EXECUTE format('CREATE POLICY tenant_rows ON %s FOR ALL USING (true) WITH CHECK (true)', target);
  END IF;
END;
$$;
--> statement-breakpoint
REVOKE ALL ON PROCEDURE enable_tenant_isolation(regclass, boolean) FROM PUBLIC;
--> statement-breakpoint

CALL enable_tenant_isolation('user_roles');
--> statement-breakpoint
CALL enable_tenant_isolation('specialties');
--> statement-breakpoint
CALL enable_tenant_isolation('rooms');
--> statement-breakpoint
CALL enable_tenant_isolation('professionals');
--> statement-breakpoint
CALL enable_tenant_isolation('professional_specialties');
--> statement-breakpoint
CALL enable_tenant_isolation('professional_schedules');
--> statement-breakpoint
CALL enable_tenant_isolation('patients');
--> statement-breakpoint
CALL enable_tenant_isolation('patient_allergies');
--> statement-breakpoint
CALL enable_tenant_isolation('patient_conditions');
--> statement-breakpoint
CALL enable_tenant_isolation('patient_medications');
--> statement-breakpoint
CALL enable_tenant_isolation('patient_allergy_reports');
--> statement-breakpoint
CALL enable_tenant_isolation('appointments');
--> statement-breakpoint
CALL enable_tenant_isolation('encounters');
--> statement-breakpoint
CALL enable_tenant_isolation('clinical_records');
--> statement-breakpoint
CALL enable_tenant_isolation('clinical_record_addendums');
--> statement-breakpoint
CALL enable_tenant_isolation('clinical_documents');
--> statement-breakpoint
CALL enable_tenant_isolation('clinical_document_files');
--> statement-breakpoint
CALL enable_tenant_isolation('attachments');
--> statement-breakpoint
CALL enable_tenant_isolation('patient_onboarding_links');
--> statement-breakpoint
CALL enable_tenant_isolation('internal_referrals');
--> statement-breakpoint
CALL enable_tenant_isolation('clinical_templates');
--> statement-breakpoint
CALL enable_tenant_isolation('document_share_links');
--> statement-breakpoint
CALL enable_tenant_isolation('tv_display_devices');
--> statement-breakpoint
CALL enable_tenant_isolation('exam_orders');
--> statement-breakpoint
CALL enable_tenant_isolation('service_prices');
--> statement-breakpoint
CALL enable_tenant_isolation('payments');
--> statement-breakpoint
CALL enable_tenant_isolation('schedule_blocks');
--> statement-breakpoint
CALL enable_tenant_isolation('consent_terms');
--> statement-breakpoint

-- Psychology: the clinic policy is RESTRICTIVE and the existing owner policy stays the only
-- permissive one, so a row is visible only to its psychologist inside its own clinic.
CALL enable_tenant_isolation('psychology_records', open_rows => false);
--> statement-breakpoint
CALL enable_tenant_isolation('psychology_record_addendums', open_rows => false);
--> statement-breakpoint

-- Ownership metadata now also stays inside the current clinic: a record of another clinic is
-- reported as missing (404), one of another psychologist of the same clinic still as forbidden.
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
    AND ((SELECT app_current_clinic_id()) IS NULL OR r.clinic_id = (SELECT app_current_clinic_id()));
$$;
--> statement-breakpoint

-- audit_logs mixes clinic events with platform events (clinic_id NULL). A clinic sees only its
-- own events; once the contract removes the escape, the platform scope sees only platform events.
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_isolation ON audit_logs AS RESTRICTIVE FOR ALL
  USING ((SELECT app_current_clinic_id()) IS NULL OR clinic_id IS NOT DISTINCT FROM (SELECT app_current_clinic_id()))
  WITH CHECK ((SELECT app_current_clinic_id()) IS NULL OR clinic_id IS NOT DISTINCT FROM (SELECT app_current_clinic_id()));
--> statement-breakpoint
CREATE POLICY tenant_rows ON audit_logs FOR ALL USING (true) WITH CHECK (true);
--> statement-breakpoint

-- A clinic reads (and its admins update) only itself. Creating or removing clinics is a
-- platform operation that runs as the schema owner (provisioning CLI), never as the web app.
ALTER TABLE clinics ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY clinic_self ON clinics FOR ALL
  USING ((SELECT app_current_clinic_id()) IS NULL OR id = (SELECT app_current_clinic_id()))
  WITH CHECK ((SELECT app_current_clinic_id()) IS NULL OR id = (SELECT app_current_clinic_id()));
--> statement-breakpoint
REVOKE INSERT, DELETE ON clinics FROM clinica_chang_app;
