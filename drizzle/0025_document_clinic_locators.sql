-- Custom SQL migration: token locators of clinical documents. Spec 02, ticket 06 (D10).
-- A public document link (and, in spec 05, /verificar) arrives before any clinic is known, while
-- document_share_links and clinical_documents are under tenant RLS. Each locator is SECURITY DEFINER
-- and returns ONLY the clinic_id, and only when that clinic is ACTIVE; the caller then opens a
-- TenantScope of that clinic and reads under RLS. Same metadata-only pattern as
-- psychology_record_ownership.

CREATE FUNCTION locate_clinic_by_share_token(target_token_hash text)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT l.clinic_id
  FROM document_share_links l
  JOIN clinics c ON c.id = l.clinic_id
  WHERE l.token_hash = target_token_hash
    AND c.status = 'ACTIVE';
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION locate_clinic_by_share_token(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION locate_clinic_by_share_token(text) TO clinica_chang_app;
--> statement-breakpoint

CREATE FUNCTION locate_clinic_by_verification_code(target_verification_code text)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT d.clinic_id
  FROM clinical_documents d
  JOIN clinics c ON c.id = d.clinic_id
  WHERE d.verification_code = target_verification_code
    AND c.status = 'ACTIVE';
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION locate_clinic_by_verification_code(text) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION locate_clinic_by_verification_code(text) TO clinica_chang_app;
