-- Custom SQL (spec 04, D9): the folding the CID-10 search applies to both the description and the
-- query: Portuguese accents removed, then lower case. IMMUTABLE, so a generated column can use it.
CREATE FUNCTION clinical_search_fold(value text) RETURNS text
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  AS $$
    SELECT lower(translate(
      value,
      'ÁÀÂÃÄáàâãäÉÈÊËéèêëÍÌÎÏíìîïÓÒÔÕÖóòôõöÚÙÛÜúùûüÇçÑñª',
      'AAAAAaaaaaEEEEeeeeIIIIiiiiOOOOOoooooUUUUuuuuCcNna'
    ))
  $$;--> statement-breakpoint
-- Custom SQL (review I10): the searchable text of a CID-10 code, its description followed by the
-- catalog's synonyms (AVC, DPOC, burnout...), folded. array_to_string is only STABLE for arrays in
-- general; over text[] it cannot change, so the wrapper is IMMUTABLE for the generated column.
CREATE FUNCTION cid10_search_text(description text, synonyms text[]) RETURNS text
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  AS $$
    SELECT clinical_search_fold(
      CASE WHEN cardinality(synonyms) = 0 THEN description ELSE description || ' ' || array_to_string(synonyms, ' ') END
    )
  $$;--> statement-breakpoint
ALTER TABLE "cid10_codes" ADD COLUMN "sex_restriction" "biological_sex";--> statement-breakpoint
ALTER TABLE "cid10_codes" ADD COLUMN "synonyms" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "cid10_codes" ADD COLUMN "search_text" text GENERATED ALWAYS AS (cid10_search_text(description_pt, synonyms)) STORED NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_clinical_records_clinic_professional_created" ON "clinical_records" USING btree ("clinic_id","professional_id","created_at");--> statement-breakpoint
ALTER TABLE "cid10_codes" ADD CONSTRAINT "chk_cid10_codes_sex_restriction" CHECK ("cid10_codes"."sex_restriction" IS NULL OR "cid10_codes"."sex_restriction" IN ('FEMALE', 'MALE'));--> statement-breakpoint
-- Custom SQL: the search matches the folded text, so its trigram index replaces the one on the raw description (0001).
-- Without a pending list (the catalog changes only at deploy), the planner costs it right from the first load.
DROP INDEX IF EXISTS idx_cid10_description_trgm;--> statement-breakpoint
CREATE INDEX idx_cid10_codes_search_text_trgm ON cid10_codes USING gin (search_text gin_trgm_ops) WITH (fastupdate = off);--> statement-breakpoint
-- Custom SQL: "N390" and "N39.0" both match the code without its dot by prefix.
CREATE INDEX idx_cid10_codes_compact_code ON cid10_codes (replace(code, '.', '') text_pattern_ops);
