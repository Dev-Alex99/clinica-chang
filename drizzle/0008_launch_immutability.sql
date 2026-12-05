-- Custom SQL migration: close immutability gaps left by 0001 (documents, consents, attachments, TRUNCATE)

-- 1. Issued clinical documents: the only permitted change is a one-time revocation.
CREATE OR REPLACE FUNCTION prevent_issued_document_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'UPDATE'
    AND OLD.revoked_at IS NULL
    AND (to_jsonb(NEW) - 'revoked_at' - 'revocation_reason')
      = (to_jsonb(OLD) - 'revoked_at' - 'revocation_reason')
  THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'Issued clinical document (id=%) is immutable; only a one-time revocation is allowed', OLD.id
    USING ERRCODE = '42501';
END;
$$;
--> statement-breakpoint

DROP TRIGGER IF EXISTS trg_clinical_documents_immutable ON clinical_documents;
--> statement-breakpoint

CREATE TRIGGER trg_clinical_documents_immutable
  BEFORE UPDATE OR DELETE ON clinical_documents
  FOR EACH ROW
  EXECUTE FUNCTION prevent_issued_document_mutation();
--> statement-breakpoint

-- 2. Signed consent terms (TCLE) are immutable.
DROP TRIGGER IF EXISTS trg_consent_terms_immutable ON consent_terms;
--> statement-breakpoint

CREATE TRIGGER trg_consent_terms_immutable
  BEFORE UPDATE OR DELETE ON consent_terms
  FOR EACH ROW
  EXECUTE FUNCTION prevent_signed_record_mutation();
--> statement-breakpoint

-- 3. Attachments are write-once.
DROP TRIGGER IF EXISTS trg_attachments_append_only ON attachments;
--> statement-breakpoint

CREATE TRIGGER trg_attachments_append_only
  BEFORE UPDATE OR DELETE ON attachments
  FOR EACH ROW
  EXECUTE FUNCTION prevent_append_only_mutation();
--> statement-breakpoint

-- 4. Row-level triggers do not fire on TRUNCATE, so block it explicitly.
DO $$
DECLARE
  protected_table text;
BEGIN
  FOREACH protected_table IN ARRAY ARRAY[
    'clinical_records',
    'clinical_record_addendums',
    'psychology_records',
    'psychology_record_addendums',
    'clinical_documents',
    'consent_terms',
    'attachments',
    'audit_logs'
  ]
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS trg_%s_no_truncate ON %I', protected_table, protected_table);
    EXECUTE format(
      'CREATE TRIGGER trg_%s_no_truncate BEFORE TRUNCATE ON %I FOR EACH STATEMENT EXECUTE FUNCTION prevent_append_only_mutation()',
      protected_table, protected_table
    );
  END LOOP;
END;
$$;
