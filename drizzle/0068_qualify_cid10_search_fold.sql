-- ops 10/02 (restore drill): pg_dump writes its scripts with search_path = '', and pg_restore failed on
-- CREATE TABLE cid10_codes because the generated column's cid10_search_text (0050) called
-- clinical_search_fold without its schema. Qualifying the call makes every dump restorable; the body,
-- volatility and result are unchanged, so the stored search_text needs no rewrite. A SET search_path
-- clause would also work but stops the planner from inlining the function.
-- Deploy: none. Replaces a function body; no lock beyond a brief catalog update.
CREATE OR REPLACE FUNCTION cid10_search_text(description text, synonyms text[]) RETURNS text
  LANGUAGE sql IMMUTABLE STRICT PARALLEL SAFE
  AS $$
    SELECT public.clinical_search_fold(
      CASE WHEN cardinality(synonyms) = 0 THEN description ELSE description || ' ' || array_to_string(synonyms, ' ') END
    )
  $$;
