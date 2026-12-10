-- Custom SQL migration: clinic configuration moves to TenantScope. Spec 02, ticket 03.
-- From this release on the app reads and writes the clinic's data in `clinics`. Edits saved in
-- clinic_settings after the expand migration copied it are carried over to clinic nº 1, with the
-- same mapping that copy used (the whole address stays as free text in address_street).
UPDATE clinics c
SET display_name = s.clinic_name,
    legal_name = s.clinic_name,
    cnpj = s.cnpj,
    cnes = s.cnes,
    address_street = s.address,
    address_number = NULL,
    address_complement = NULL,
    address_neighborhood = NULL,
    address_cep = NULL,
    address_uf = NULL,
    city = s.city,
    phone = s.phone,
    email = s.email,
    updated_at = s.updated_at
FROM clinic_settings s
WHERE c.id = '00000000-0000-7000-8000-000000000001'::uuid
  AND s.id = 'default'
  AND s.updated_at > c.updated_at;
--> statement-breakpoint

-- Whether a user also belongs to a clinic other than the current scope's. The admin of one clinic
-- may edit the global account (name, password, platform block) only when it belongs to no other
-- clinic (spec 02, D2), and user_roles of other clinics are hidden by RLS. SECURITY DEFINER, and
-- it answers only a boolean. Without a scope it answers true, the answer that edits nothing global.
CREATE FUNCTION user_belongs_to_other_clinic(target_user_id uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT CASE
    WHEN app_current_clinic_id() IS NULL THEN true
    ELSE EXISTS (
      SELECT 1 FROM user_roles r
      WHERE r.user_id = target_user_id AND r.clinic_id <> app_current_clinic_id()
    )
  END;
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION user_belongs_to_other_clinic(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION user_belongs_to_other_clinic(uuid) TO clinica_chang_app;
