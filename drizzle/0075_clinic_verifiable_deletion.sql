-- docs/legal ticket 7 (2026-12-28): owner-only verifiable clinic deletion (DPA Clause 10).
-- Extends immutability/append-only triggers to permit DELETE strictly when executed by
-- clinica_chang_owner inside purge_suspended_clinic(p_clinic_id) for a SUSPENDED clinic,
-- without weakening runtime invariants for clinica_chang_app or UPDATE/TRUNCATE operations.
-- Deploy: none. Replaces trigger functions and creates owner-only helper/purge functions;
-- no table rewrites or long locks.

CREATE OR REPLACE FUNCTION public.is_clinic_purge_delete_allowed(
  p_row_clinic_id uuid,
  p_row_orphan_user_id uuid DEFAULT NULL
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_purge_clinic_text text;
  v_purge_clinic_id uuid;
  v_orphan_user_text text;
  v_orphan_user_id uuid;
BEGIN
  IF current_user <> 'clinica_chang_owner' THEN
    RETURN false;
  END IF;

  v_purge_clinic_text := NULLIF(current_setting('app.clinic_purge_id', true), '');
  IF v_purge_clinic_text IS NULL THEN
    RETURN false;
  END IF;

  BEGIN
    v_purge_clinic_id := v_purge_clinic_text::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RETURN false;
  END;

  IF NOT EXISTS (
    SELECT 1
      FROM public.clinics
     WHERE id = v_purge_clinic_id
       AND status = 'SUSPENDED'
  ) THEN
    RETURN false;
  END IF;

  IF p_row_clinic_id IS NOT NULL THEN
    RETURN p_row_clinic_id = v_purge_clinic_id;
  END IF;

  IF p_row_orphan_user_id IS NULL THEN
    RETURN false;
  END IF;

  v_orphan_user_text := NULLIF(current_setting('app.clinic_purge_orphan_user_id', true), '');
  IF v_orphan_user_text IS NULL THEN
    RETURN false;
  END IF;

  BEGIN
    v_orphan_user_id := v_orphan_user_text::uuid;
  EXCEPTION WHEN invalid_text_representation THEN
    RETURN false;
  END;

  RETURN p_row_orphan_user_id = v_orphan_user_id
    AND NOT EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = v_orphan_user_id)
    AND NOT EXISTS (SELECT 1 FROM public.professionals WHERE user_id = v_orphan_user_id);
END;
$$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION public.is_clinic_purge_delete_allowed(uuid, uuid) FROM PUBLIC;
--> statement-breakpoint

-- 1. Signed clinical_records, psychology_records, and consent_terms
CREATE OR REPLACE FUNCTION public.prevent_signed_record_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF OLD.status = 'SIGNED' THEN
    IF TG_OP = 'DELETE' THEN
      IF current_user = 'clinica_chang_owner' THEN
        IF public.is_clinic_purge_delete_allowed(OLD.clinic_id, NULL) THEN
          RETURN OLD;
        END IF;
      END IF;
    END IF;

    RAISE EXCEPTION 'Signed record in table "%" (id=%) is immutable and cannot be %d',
      TG_TABLE_NAME, OLD.id, LOWER(TG_OP)
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  RETURN NEW;
END;
$$;
--> statement-breakpoint

-- 2. Strictly append-only tables and TRUNCATE guards (UPDATE and TRUNCATE remain unconditionally blocked)
CREATE OR REPLACE FUNCTION public.prevent_append_only_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row jsonb;
  v_clinic_id uuid;
  v_orphan_user_id uuid;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_user = 'clinica_chang_owner' THEN
      v_row := to_jsonb(OLD);
      v_clinic_id := NULLIF(v_row->>'clinic_id', '')::uuid;
      IF v_clinic_id IS NULL THEN
        IF TG_TABLE_NAME = 'user_terms_acceptances' THEN
          v_orphan_user_id := NULLIF(v_row->>'user_id', '')::uuid;
        ELSIF TG_TABLE_NAME = 'audit_logs' THEN
          v_orphan_user_id := NULLIF(v_row->>'actor_id', '')::uuid;
        END IF;
      END IF;
      IF public.is_clinic_purge_delete_allowed(v_clinic_id, v_orphan_user_id) THEN
        RETURN OLD;
      END IF;
    END IF;
  END IF;

  RAISE EXCEPTION 'Table "%" is strictly append-only; % operations are prohibited',
    TG_TABLE_NAME, TG_OP
    USING ERRCODE = '42501';
END;
$$;
--> statement-breakpoint

-- 3. Issued clinical_documents
CREATE OR REPLACE FUNCTION public.prevent_issued_document_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE'
    AND OLD.revoked_at IS NULL
    AND (to_jsonb(NEW) - 'revoked_at' - 'revocation_reason')
      = (to_jsonb(OLD) - 'revoked_at' - 'revocation_reason')
  THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF current_user = 'clinica_chang_owner' THEN
      IF public.is_clinic_purge_delete_allowed(OLD.clinic_id, NULL) THEN
        RETURN OLD;
      END IF;
    END IF;
  END IF;

  RAISE EXCEPTION 'Issued clinical document (id=%) is immutable; only a one-time revocation is allowed', OLD.id
    USING ERRCODE = '42501';
END;
$$;
--> statement-breakpoint

-- 4. Patient allergy reports (single-review immutability)
CREATE OR REPLACE FUNCTION public.enforce_allergy_report_single_review()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'UPDATE'
    AND OLD.status = 'PENDING_REVIEW'
    AND NEW.status IN ('CONFIRMED', 'DISMISSED')
    AND (to_jsonb(NEW) - 'status' - 'reviewed_by_professional_id' - 'reviewed_at' - 'dismiss_reason' - 'confirmed_allergy_ids')
      = (to_jsonb(OLD) - 'status' - 'reviewed_by_professional_id' - 'reviewed_at' - 'dismiss_reason' - 'confirmed_allergy_ids')
  THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF current_user = 'clinica_chang_owner' THEN
      IF public.is_clinic_purge_delete_allowed(OLD.clinic_id, NULL) THEN
        RETURN OLD;
      END IF;
    END IF;
  END IF;

  RAISE EXCEPTION 'Patient allergy report (id=%) allows only one review out of PENDING_REVIEW', OLD.id
    USING ERRCODE = '42501';
END;
$$;
--> statement-breakpoint

-- 5. Locked encounter triages
CREATE OR REPLACE FUNCTION public.prevent_locked_triage_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_user = 'clinica_chang_owner' THEN
      IF public.is_clinic_purge_delete_allowed(OLD.clinic_id, NULL) THEN
        RETURN OLD;
      END IF;
    END IF;

    RAISE EXCEPTION 'Triage in table "%" (id=%) is locked and cannot be %d',
      TG_TABLE_NAME, OLD.id, LOWER(TG_OP)
      USING ERRCODE = '42501';
  END IF;

  IF OLD.locked_at IS NOT NULL THEN
    RAISE EXCEPTION 'Triage in table "%" (id=%) is locked and cannot be %d',
      TG_TABLE_NAME, OLD.id, LOWER(TG_OP)
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;
--> statement-breakpoint

-- 6. Clinical record images
CREATE OR REPLACE FUNCTION public.prevent_signed_record_image_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  target_record_id uuid;
  record_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF current_user = 'clinica_chang_owner' THEN
      IF public.is_clinic_purge_delete_allowed(OLD.clinic_id, NULL) THEN
        RETURN OLD;
      END IF;
    END IF;

    RAISE EXCEPTION 'Images in table "%" (id=%) are never deleted', TG_TABLE_NAME, OLD.id
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'UPDATE' AND (
    NEW.clinical_record_id IS DISTINCT FROM OLD.clinical_record_id
    OR NEW.patient_id IS DISTINCT FROM OLD.patient_id
    OR NEW.attachment_id IS DISTINCT FROM OLD.attachment_id
    OR NEW.clinic_id IS DISTINCT FROM OLD.clinic_id
  ) THEN
    RAISE EXCEPTION 'Image in table "%" (id=%) cannot change its record, patient or file', TG_TABLE_NAME, OLD.id
      USING ERRCODE = '42501';
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.removed_at IS NOT NULL AND (
    NEW.removed_at IS DISTINCT FROM OLD.removed_at
    OR NEW.removed_by_user_id IS DISTINCT FROM OLD.removed_by_user_id
  ) THEN
    RAISE EXCEPTION 'Image in table "%" (id=%) was removed from its report and stays removed', TG_TABLE_NAME, OLD.id
      USING ERRCODE = '42501';
  END IF;

  target_record_id := NEW.clinical_record_id;
  SELECT status::text INTO record_status FROM public.clinical_records WHERE id = target_record_id FOR SHARE;
  IF record_status = 'SIGNED' THEN
    RAISE EXCEPTION 'Clinical record (id=%) is SIGNED: its images in table "%" are frozen (%)',
      target_record_id, TG_TABLE_NAME, TG_OP
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$$;
--> statement-breakpoint

-- 7. Owner-only verifiable clinic purge function (DPA Clause 10.2(c)).
-- Never granted to PUBLIC or clinica_chang_app; executes strictly as clinica_chang_owner.
CREATE OR REPLACE FUNCTION public.purge_suspended_clinic(p_clinic_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
VOLATILE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_clinic_status text;
  v_candidate_user_ids uuid[];
  v_user_id uuid;
  v_is_referenced boolean;
  v_table_name text;
  v_count bigint;
  v_counts jsonb := '{}'::jsonb;
  v_audit_count bigint := 0;
  v_terms_count bigint := 0;
  v_devices_count bigint := 0;
  v_recovery_count bigint := 0;
  v_sessions_count bigint := 0;
  v_users_count bigint := 0;
  v_clinic_tables CONSTANT text[] := ARRAY[
    -- Level 1: leaf clinic tables
    'clinical_record_addendums',
    'psychology_record_addendums',
    'clinical_document_files',
    'document_share_links',
    'document_issuance_requests',
    'clinical_record_images',
    'immunotherapy_dose_reactions',
    'observations',
    'patient_allergy_reports',
    'patient_privacy_records',
    'data_subject_requests',
    'chart_access_grants',
    'internal_referrals',
    'clinical_templates',
    'patient_allergies',
    'patient_conditions',
    'patient_medications',
    'payments',
    'consent_terms',
    'clinic_invitations',
    'tv_display_devices',
    'schedule_blocks',
    'service_prices',
    'professional_schedules',
    'professional_specialties',
    'product_tour_progress',
    'audit_logs',
    -- Level 2
    'immunotherapy_doses',
    'exam_orders',
    'encounter_triages',
    'psychology_records',
    -- Level 3
    'immunotherapy_courses',
    'attachments',
    'clinical_documents',
    'patient_onboarding_links',
    -- Level 4
    'clinical_records',
    -- Level 5
    'encounters',
    -- Level 6
    'appointments',
    -- Level 7
    'patients',
    -- Level 8: clinic staff and structure
    'professionals',
    'specialties',
    'rooms',
    'user_roles'
  ];
BEGIN
  IF current_user <> 'clinica_chang_owner' THEN
    RAISE EXCEPTION 'purge_suspended_clinic may only be executed by clinica_chang_owner'
      USING ERRCODE = '42501';
  END IF;

  IF p_clinic_id IS NULL THEN
    RAISE EXCEPTION 'Clinic id is required'
      USING ERRCODE = '22004';
  END IF;

  SELECT status::text
    INTO v_clinic_status
    FROM public.clinics
   WHERE id = p_clinic_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Clinic % not found', p_clinic_id
      USING ERRCODE = 'P0002';
  END IF;

  IF v_clinic_status <> 'SUSPENDED' THEN
    RAISE EXCEPTION 'Clinic % must be SUSPENDED before purge (current status: %)',
      p_clinic_id, v_clinic_status
      USING ERRCODE = '42501';
  END IF;

  -- Snapshot candidate member accounts of this clinic before deleting membership rows.
  SELECT COALESCE(array_agg(DISTINCT u.user_id), ARRAY[]::uuid[])
    INTO v_candidate_user_ids
    FROM (
      SELECT user_id FROM public.user_roles WHERE clinic_id = p_clinic_id
      UNION
      SELECT user_id FROM public.professionals WHERE clinic_id = p_clinic_id
      UNION
      SELECT user_id FROM public.product_tour_progress WHERE clinic_id = p_clinic_id
    ) AS u;

  PERFORM set_config('app.clinic_purge_id', p_clinic_id::text, true);
  PERFORM set_config('app.clinic_purge_orphan_user_id', '', true);

  -- Delete all clinic-scoped rows in FK-safe order.
  FOREACH v_table_name IN ARRAY v_clinic_tables LOOP
    EXECUTE format('DELETE FROM public.%I WHERE clinic_id = $1', v_table_name)
      USING p_clinic_id;
    GET DIAGNOSTICS v_count = ROW_COUNT;
    IF v_table_name = 'audit_logs' THEN
      v_audit_count := v_count;
    ELSE
      v_counts := v_counts || jsonb_build_object(v_table_name, v_count);
    END IF;
  END LOOP;

  -- Detach any remaining multi-clinic sessions pointing at the purged clinic.
  UPDATE public.sessions
     SET active_clinic_id = NULL
   WHERE active_clinic_id = p_clinic_id;

  -- Delete accounts that belonged solely to the purged clinic and hold zero references elsewhere.
  FOREACH v_user_id IN ARRAY v_candidate_user_ids LOOP
    v_is_referenced :=
      EXISTS (SELECT 1 FROM public.user_roles WHERE user_id = v_user_id OR granted_by = v_user_id)
      OR EXISTS (SELECT 1 FROM public.professionals WHERE user_id = v_user_id)
      OR EXISTS (SELECT 1 FROM public.audit_logs WHERE clinic_id IS NOT NULL AND actor_id = v_user_id)
      OR EXISTS (SELECT 1 FROM public.patients WHERE created_by = v_user_id)
      OR EXISTS (SELECT 1 FROM public.appointments WHERE created_by = v_user_id)
      OR EXISTS (SELECT 1 FROM public.encounters WHERE checked_in_by = v_user_id)
      OR EXISTS (SELECT 1 FROM public.attachments WHERE uploaded_by = v_user_id)
      OR EXISTS (SELECT 1 FROM public.payments WHERE received_by_user_id = v_user_id)
      OR EXISTS (SELECT 1 FROM public.schedule_blocks WHERE created_by_user_id = v_user_id)
      OR EXISTS (SELECT 1 FROM public.clinic_invitations WHERE invited_by = v_user_id OR accepted_by = v_user_id)
      OR EXISTS (SELECT 1 FROM public.patient_onboarding_links WHERE created_by_user_id = v_user_id)
      OR EXISTS (SELECT 1 FROM public.internal_referrals WHERE resolved_by_user_id = v_user_id)
      OR EXISTS (SELECT 1 FROM public.clinical_templates WHERE updated_by_user_id = v_user_id)
      OR EXISTS (SELECT 1 FROM public.document_share_links WHERE created_by_user_id = v_user_id)
      OR EXISTS (SELECT 1 FROM public.tv_display_devices WHERE paired_by_user_id = v_user_id)
      OR EXISTS (SELECT 1 FROM public.exam_orders WHERE recorded_by_user_id = v_user_id)
      OR EXISTS (SELECT 1 FROM public.encounter_triages WHERE recorded_by_user_id = v_user_id)
      OR EXISTS (SELECT 1 FROM public.observations WHERE recorded_by_user_id = v_user_id)
      OR EXISTS (SELECT 1 FROM public.chart_access_grants WHERE user_id = v_user_id)
      OR EXISTS (SELECT 1 FROM public.document_issuance_requests WHERE requested_by_user_id = v_user_id)
      OR EXISTS (SELECT 1 FROM public.immunotherapy_courses WHERE started_by_user_id = v_user_id)
      OR EXISTS (SELECT 1 FROM public.immunotherapy_doses WHERE recorded_by_user_id = v_user_id)
      OR EXISTS (SELECT 1 FROM public.immunotherapy_dose_reactions WHERE recorded_by_user_id = v_user_id)
      OR EXISTS (SELECT 1 FROM public.clinical_record_images WHERE added_by_user_id = v_user_id OR removed_by_user_id = v_user_id)
      OR EXISTS (SELECT 1 FROM public.patient_privacy_records WHERE recorded_by_user_id = v_user_id)
      OR EXISTS (SELECT 1 FROM public.data_subject_requests WHERE created_by_user_id = v_user_id OR handled_by_user_id = v_user_id)
      OR EXISTS (SELECT 1 FROM public.product_tour_progress WHERE user_id = v_user_id);

    IF NOT v_is_referenced THEN
      PERFORM set_config('app.clinic_purge_orphan_user_id', v_user_id::text, true);

      DELETE FROM public.user_terms_acceptances WHERE user_id = v_user_id;
      GET DIAGNOSTICS v_count = ROW_COUNT;
      v_terms_count := v_terms_count + v_count;

      DELETE FROM public.audit_logs WHERE clinic_id IS NULL AND actor_id = v_user_id;
      GET DIAGNOSTICS v_count = ROW_COUNT;
      v_audit_count := v_audit_count + v_count;

      DELETE FROM public.user_remembered_devices WHERE user_id = v_user_id;
      GET DIAGNOSTICS v_count = ROW_COUNT;
      v_devices_count := v_devices_count + v_count;

      DELETE FROM public.user_mfa_recovery_codes WHERE user_id = v_user_id;
      GET DIAGNOSTICS v_count = ROW_COUNT;
      v_recovery_count := v_recovery_count + v_count;

      DELETE FROM public.sessions WHERE user_id = v_user_id;
      GET DIAGNOSTICS v_count = ROW_COUNT;
      v_sessions_count := v_sessions_count + v_count;

      DELETE FROM public.users WHERE id = v_user_id;
      GET DIAGNOSTICS v_count = ROW_COUNT;
      v_users_count := v_users_count + v_count;

      PERFORM set_config('app.clinic_purge_orphan_user_id', '', true);
    END IF;
  END LOOP;

  v_counts := v_counts || jsonb_build_object(
    'audit_logs', v_audit_count,
    'user_terms_acceptances', v_terms_count,
    'user_remembered_devices', v_devices_count,
    'user_mfa_recovery_codes', v_recovery_count,
    'sessions', v_sessions_count,
    'users', v_users_count
  );

  DELETE FROM public.clinics WHERE id = p_clinic_id;
  GET DIAGNOSTICS v_count = ROW_COUNT;
  v_counts := v_counts || jsonb_build_object('clinics', v_count);

  PERFORM set_config('app.clinic_purge_id', '', true);
  PERFORM set_config('app.clinic_purge_orphan_user_id', '', true);

  RETURN v_counts;
END;
$$;
--> statement-breakpoint

REVOKE ALL ON FUNCTION public.purge_suspended_clinic(uuid) FROM PUBLIC;
