-- qa 06/06 (F06): reception types "antonio" and must find "Antônio". The patient search compares the
-- name and the nome social folded by patient_name_fold (accents removed by unaccent, then lower case)
-- against the folded term. unaccent() is only STABLE (its dictionary could change), so an IMMUTABLE
-- wrapper with the dictionary and the function fully qualified lets an expression index use it.
-- The trigram indexes on the folded names replace the ones on the raw names (0001), which no query uses.
-- Deploy: none. unaccent is a trusted extension (no superuser needed). Building the two indexes takes
-- a SHARE lock on patients (writes wait, reads go on) for the time of one pass over the table.
CREATE EXTENSION IF NOT EXISTS unaccent WITH SCHEMA public;--> statement-breakpoint
CREATE FUNCTION patient_name_fold(value text) RETURNS text
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  AS $$
    SELECT lower(public.unaccent('public.unaccent'::regdictionary, value))
  $$;--> statement-breakpoint
DROP INDEX IF EXISTS idx_patients_full_name_trgm;--> statement-breakpoint
DROP INDEX IF EXISTS idx_patients_social_name_trgm;--> statement-breakpoint
CREATE INDEX idx_patients_full_name_fold_trgm
  ON patients USING gin (patient_name_fold(full_name) gin_trgm_ops);--> statement-breakpoint
CREATE INDEX idx_patients_social_name_fold_trgm
  ON patients USING gin (patient_name_fold(social_name) gin_trgm_ops)
  WHERE social_name IS NOT NULL;
