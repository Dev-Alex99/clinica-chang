-- Custom SQL migration: PostgreSQL immutability triggers, retention guards, and trigram search indexes

CREATE EXTENSION IF NOT EXISTS pg_trgm;
--> statement-breakpoint

-- 1. Prevent UPDATE or DELETE on signed clinical_records and psychology_records (CFM / CFP compliance)
CREATE OR REPLACE FUNCTION prevent_signed_record_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF OLD.status = 'SIGNED' THEN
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

DROP TRIGGER IF EXISTS trg_clinical_records_immutable ON clinical_records;
--> statement-breakpoint

CREATE TRIGGER trg_clinical_records_immutable
  BEFORE UPDATE OR DELETE ON clinical_records
  FOR EACH ROW
  EXECUTE FUNCTION prevent_signed_record_mutation();
--> statement-breakpoint

DROP TRIGGER IF EXISTS trg_psychology_records_immutable ON psychology_records;
--> statement-breakpoint

CREATE TRIGGER trg_psychology_records_immutable
  BEFORE UPDATE OR DELETE ON psychology_records
  FOR EACH ROW
  EXECUTE FUNCTION prevent_signed_record_mutation();
--> statement-breakpoint

-- 2. Prevent UPDATE or DELETE on strictly append-only tables (addendums & audit_logs)
CREATE OR REPLACE FUNCTION prevent_append_only_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Table "%" is strictly append-only; % operations are prohibited',
    TG_TABLE_NAME, TG_OP
    USING ERRCODE = '42501';
END;
$$;
--> statement-breakpoint

DROP TRIGGER IF EXISTS trg_clinical_record_addendums_append_only ON clinical_record_addendums;
--> statement-breakpoint

CREATE TRIGGER trg_clinical_record_addendums_append_only
  BEFORE UPDATE OR DELETE ON clinical_record_addendums
  FOR EACH ROW
  EXECUTE FUNCTION prevent_append_only_mutation();
--> statement-breakpoint

DROP TRIGGER IF EXISTS trg_psychology_record_addendums_append_only ON psychology_record_addendums;
--> statement-breakpoint

CREATE TRIGGER trg_psychology_record_addendums_append_only
  BEFORE UPDATE OR DELETE ON psychology_record_addendums
  FOR EACH ROW
  EXECUTE FUNCTION prevent_append_only_mutation();
--> statement-breakpoint

DROP TRIGGER IF EXISTS trg_audit_logs_append_only ON audit_logs;
--> statement-breakpoint

CREATE TRIGGER trg_audit_logs_append_only
  BEFORE UPDATE OR DELETE ON audit_logs
  FOR EACH ROW
  EXECUTE FUNCTION prevent_append_only_mutation();
--> statement-breakpoint

-- 3. Prevent physical deletion of patients with clinical/psychological records or documents (CFM 20-year retention / LGPD Art. 16)
CREATE OR REPLACE FUNCTION prevent_patient_deletion_with_records()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM clinical_records WHERE patient_id = OLD.id)
    OR EXISTS (SELECT 1 FROM psychology_records WHERE patient_id = OLD.id)
    OR EXISTS (SELECT 1 FROM clinical_documents WHERE patient_id = OLD.id)
  THEN
    RAISE EXCEPTION 'Cannot delete patient (id=%) with existing clinical records or documents', OLD.id
      USING ERRCODE = '42501';
  END IF;

  RETURN OLD;
END;
$$;
--> statement-breakpoint

DROP TRIGGER IF EXISTS trg_patients_prevent_delete_with_records ON patients;
--> statement-breakpoint

CREATE TRIGGER trg_patients_prevent_delete_with_records
  BEFORE DELETE ON patients
  FOR EACH ROW
  EXECUTE FUNCTION prevent_patient_deletion_with_records();
--> statement-breakpoint

-- 4. Trigram GIN indexes for accent/typo-tolerant search on patients and clinical catalogs
CREATE INDEX IF NOT EXISTS idx_patients_full_name_trgm
  ON patients USING gin (full_name gin_trgm_ops);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_patients_social_name_trgm
  ON patients USING gin (social_name gin_trgm_ops)
  WHERE social_name IS NOT NULL;
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_cid10_description_trgm
  ON cid10_codes USING gin (description_pt gin_trgm_ops);
--> statement-breakpoint

CREATE INDEX IF NOT EXISTS idx_ciap2_description_trgm
  ON ciap2_codes USING gin (description_pt gin_trgm_ops);
