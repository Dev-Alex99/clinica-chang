-- Custom SQL migration: clinic locators of the public pre-cadastro and TCLE routes. Spec 02,
-- ticket 04 (D10). Those pages know only a token. These SECURITY DEFINER functions map the token
-- hash to the clinic that issued it, so the service can open that clinic's TenantScope and read
-- the row normally under RLS. They return only the clinic id (no row data, same metadata-only
-- pattern as psychology_record_ownership and locate_clinic_by_tv_device_token) and only for an
-- ACTIVE clinic: a suspended clinic's token is as unknown as an invalid one.
CREATE FUNCTION locate_clinic_by_onboarding_token(target_token_hash bpchar)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT l.clinic_id
  FROM patient_onboarding_links l
  JOIN clinics c ON c.id = l.clinic_id
  WHERE l.token_hash = target_token_hash
    AND c.status = 'ACTIVE';
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION locate_clinic_by_onboarding_token(bpchar) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION locate_clinic_by_onboarding_token(bpchar) TO clinica_chang_app;
--> statement-breakpoint

CREATE FUNCTION locate_clinic_by_consent_token(target_token_hash bpchar)
RETURNS uuid
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT t.clinic_id
  FROM consent_terms t
  JOIN clinics c ON c.id = t.clinic_id
  WHERE t.token_hash = target_token_hash
    AND c.status = 'ACTIVE';
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION locate_clinic_by_consent_token(bpchar) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION locate_clinic_by_consent_token(bpchar) TO clinica_chang_app;
