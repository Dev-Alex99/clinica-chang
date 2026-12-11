-- Spec 04 review I5: a code deactivated after a value was recorded takes no new value, but a row that
-- supersedes an existing one (a correction or a retraction) is still accepted, so a mistyped value is
-- never stuck as current. Review N1: the superseded row must be of the same patient and code, so a
-- correction can never retract another patient's or another code's value. Same function as 0049
-- otherwise; the trigger keeps pointing at it.
CREATE OR REPLACE FUNCTION validate_observation_value()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  catalog observation_codes%ROWTYPE;
BEGIN
  IF NEW.supersedes_id IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM observations
    WHERE id = NEW.supersedes_id AND patient_id = NEW.patient_id AND code = NEW.code
  ) THEN
    RAISE EXCEPTION 'A correction supersedes a row of the same patient and code' USING ERRCODE = '23514';
  END IF;
  SELECT * INTO catalog FROM observation_codes WHERE code = NEW.code;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF NOT catalog.is_active AND NEW.supersedes_id IS NULL THEN
    RAISE EXCEPTION 'Observation code % is inactive', NEW.code USING ERRCODE = '23514';
  END IF;
  IF num_nonnulls(NEW.value, NEW.value_text, NEW.value_code, NEW.value_date) = 0 THEN
    RETURN NEW;
  END IF;
  IF (catalog.value_type = 'QUANTITY' AND NEW.value IS NULL)
    OR (catalog.value_type = 'TEXT' AND NEW.value_text IS NULL)
    OR (catalog.value_type = 'CODED' AND NEW.value_code IS NULL)
    OR (catalog.value_type = 'DATE' AND NEW.value_date IS NULL) THEN
    RAISE EXCEPTION 'Observation code % takes a % value', NEW.code, catalog.value_type USING ERRCODE = '23514';
  END IF;
  IF catalog.value_type = 'QUANTITY'
    AND (NEW.value < catalog.min_plausible OR NEW.value > catalog.max_plausible) THEN
    RAISE EXCEPTION 'Observation value outside the plausible range of %', NEW.code USING ERRCODE = '23514';
  END IF;
  IF catalog.value_type = 'CODED'
    AND NOT catalog.answers @> jsonb_build_array(jsonb_build_object('code', NEW.value_code)) THEN
    RAISE EXCEPTION 'Observation answer is not one of the answers of %', NEW.code USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
