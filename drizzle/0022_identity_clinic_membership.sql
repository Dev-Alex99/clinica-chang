-- Custom SQL migration: identity across clinics. Spec 02, ticket 02.
-- Sessions alive before multi-tenancy keep working in clinic nº 1, the only clinic they knew.
UPDATE sessions
SET active_clinic_id = '00000000-0000-7000-8000-000000000001'::uuid
WHERE active_clinic_id IS NULL
  AND revoked_at IS NULL
  AND expires_at > now();
--> statement-breakpoint

-- The clinics a user may work in: active clinics where the user holds at least one role.
-- SECURITY DEFINER because login and the clinic picker run before any TenantScope exists, and
-- user_roles/clinics are under RLS. It returns only the id and the display name of each clinic.
CREATE FUNCTION list_user_clinics(target_user_id uuid)
RETURNS TABLE (clinic_id uuid, display_name text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT c.id, c.display_name
  FROM clinics c
  WHERE c.status = 'ACTIVE'
    AND EXISTS (
      SELECT 1 FROM user_roles r WHERE r.clinic_id = c.id AND r.user_id = target_user_id
    )
  ORDER BY c.display_name, c.id;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION list_user_clinics(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION list_user_clinics(uuid) TO clinica_chang_app;
