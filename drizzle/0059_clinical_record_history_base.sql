-- Spec 04 review I4: the history values (OD5) a draft was prefilled with, so signing writes a history
-- value only when the doctor changed it, never a stale prefill over a newer value. Nullable without a
-- default: a metadata-only change, no table rewrite. Drafts created before it keep NULL and are
-- compared with the patient's current value, as before.
ALTER TABLE "clinical_records" ADD COLUMN "history_base" jsonb;
