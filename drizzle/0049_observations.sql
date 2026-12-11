-- Spec 04, ticket 01 (D2, ADR 0004): vital_sign_measurements becomes observations, coded against the
-- global observation_codes catalog. No parallel table: the rows of 0038 keep their id, code, value and
-- measured_at. Turning `code` from the vital_sign_code enum into varchar(40) rewrites the table; every
-- other change is metadata (deploy checklist of spec 04 in the wiki).

-- 1. The catalog (global, curated by the platform, read-only for the app role).
CREATE TYPE "public"."observation_category" AS ENUM('VITAL', 'ANTHROPOMETRY', 'LAB', 'ALLERGY_TEST', 'ULTRASOUND', 'HISTORY', 'SCORE');--> statement-breakpoint
CREATE TYPE "public"."observation_value_type" AS ENUM('QUANTITY', 'TEXT', 'CODED', 'DATE');--> statement-breakpoint
CREATE TYPE "public"."observation_interpretation" AS ENUM('NORMAL', 'LOW', 'HIGH', 'CRITICAL_LOW', 'CRITICAL_HIGH', 'ABNORMAL', 'POSITIVE', 'NEGATIVE', 'EQUIVOCAL');--> statement-breakpoint
CREATE TYPE "public"."effective_date_precision" AS ENUM('DAY', 'INSTANT');--> statement-breakpoint
CREATE TABLE "observation_codes" (
	"code" varchar(40) PRIMARY KEY NOT NULL,
	"loinc" varchar(20),
	"display_pt" varchar(200) NOT NULL,
	"category" "observation_category" NOT NULL,
	"value_type" "observation_value_type" NOT NULL,
	"ucum" varchar(20),
	"decimals" smallint,
	"min_plausible" numeric(7, 2),
	"max_plausible" numeric(7, 2),
	"answers" jsonb,
	"default_reference_low" numeric(7, 2),
	"default_reference_high" numeric(7, 2),
	"default_reference_text" varchar(200),
	"is_active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "chk_observation_codes_quantity_unit" CHECK ("observation_codes"."value_type" <> 'QUANTITY' OR "observation_codes"."ucum" IS NOT NULL),
	CONSTRAINT "chk_observation_codes_coded_answers" CHECK (("observation_codes"."value_type" = 'CODED') = ("observation_codes"."answers" IS NOT NULL AND jsonb_typeof("observation_codes"."answers") = 'array')),
	CONSTRAINT "chk_observation_codes_plausible_range" CHECK ("observation_codes"."min_plausible" IS NULL OR "observation_codes"."max_plausible" IS NULL OR "observation_codes"."min_plausible" <= "observation_codes"."max_plausible")
);
--> statement-breakpoint
CREATE TABLE "observation_code_reference_ranges" (
	"id" uuid PRIMARY KEY NOT NULL,
	"code" varchar(40) NOT NULL,
	"biological_sex" "biological_sex",
	"age_from_days" integer,
	"age_to_days" integer,
	"reference_low" numeric(7, 2),
	"reference_high" numeric(7, 2),
	"reference_text" varchar(200),
	CONSTRAINT "chk_observation_code_reference_ranges_age" CHECK ("observation_code_reference_ranges"."age_from_days" IS NULL OR "observation_code_reference_ranges"."age_to_days" IS NULL OR "observation_code_reference_ranges"."age_from_days" < "observation_code_reference_ranges"."age_to_days")
);
--> statement-breakpoint
ALTER TABLE "observation_code_reference_ranges" ADD CONSTRAINT "observation_code_reference_ranges_code_observation_codes_code_fk" FOREIGN KEY ("code") REFERENCES "public"."observation_codes"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_observation_code_reference_ranges_code" ON "observation_code_reference_ranges" USING btree ("code");--> statement-breakpoint

-- Least privilege (0033): listed in src/test/app-role-privileges.ts, like cid10_codes.
GRANT SELECT ON observation_codes, observation_code_reference_ranges TO clinica_chang_app;
--> statement-breakpoint

-- The ten VITAL codes of spec 03 keep their keys, so no row of 0038 changes its code. The deploy
-- bootstrap upserts the same rows from src/lib/clinical/observation-codes.ts; a test keeps them equal
-- to VITAL_SIGN_DEFINITIONS (LOINC, UCUM, range).
INSERT INTO observation_codes (code, loinc, display_pt, category, value_type, ucum, decimals, min_plausible, max_plausible)
VALUES
  ('BP_SYSTOLIC', '8480-6', 'PA Sistólica (mmHg)', 'VITAL', 'QUANTITY', 'mm[Hg]', 0, 30, 350),
  ('BP_DIASTOLIC', '8462-4', 'PA Diastólica (mmHg)', 'VITAL', 'QUANTITY', 'mm[Hg]', 0, 20, 250),
  ('HEART_RATE', '8867-4', 'FC (bpm)', 'VITAL', 'QUANTITY', '/min', 0, 20, 300),
  ('RESPIRATORY_RATE', '9279-1', 'FR (irpm)', 'VITAL', 'QUANTITY', '/min', 0, 4, 80),
  ('TEMPERATURE', '8310-5', 'Temp. (°C)', 'VITAL', 'QUANTITY', 'Cel', 1, 30, 45),
  ('SPO2', '59408-5', 'SpO2 (%)', 'VITAL', 'QUANTITY', '%', 0, 50, 100),
  ('WEIGHT', '29463-7', 'Peso (kg)', 'VITAL', 'QUANTITY', 'kg', 2, 0.2, 500),
  ('HEIGHT', '8302-2', 'Altura (cm)', 'VITAL', 'QUANTITY', 'cm', 1, 20, 300),
  ('CAPILLARY_GLUCOSE', '32016-8', 'Glicemia capilar (mg/dL)', 'VITAL', 'QUANTITY', 'mg/dL', 0, 10, 1000),
  ('HEAD_CIRCUMFERENCE', '9843-4', 'Perímetro cefálico (cm)', 'VITAL', 'QUANTITY', 'cm', 1, 20, 70);
--> statement-breakpoint

-- 2. The table, its type, constraints, indexes and triggers take the new name. RLS, its policies and
-- the grants (SELECT, INSERT) follow the table.
ALTER TABLE "vital_sign_measurements" RENAME TO "observations";--> statement-breakpoint
ALTER TYPE "public"."vital_sign_source" RENAME TO "observation_source";--> statement-breakpoint
-- Not used in this migration: a value added inside a transaction cannot be used before it commits.
ALTER TYPE "public"."observation_source" ADD VALUE 'EXAM_RESULT';--> statement-breakpoint
-- Reserved for spec 06 (values read from a lab PDF, pending review); nothing writes it yet.
ALTER TYPE "public"."observation_source" ADD VALUE 'AI_EXTRACTION';--> statement-breakpoint
ALTER TABLE "observations" RENAME CONSTRAINT "vital_sign_measurements_pkey" TO "observations_pkey";--> statement-breakpoint
ALTER TABLE "observations" RENAME CONSTRAINT "uq_vital_sign_measurements_clinic_id_id" TO "uq_observations_clinic_id_id";--> statement-breakpoint
ALTER TABLE "observations" RENAME CONSTRAINT "vital_sign_measurements_clinic_id_clinics_id_fk" TO "observations_clinic_id_clinics_id_fk";--> statement-breakpoint
ALTER TABLE "observations" RENAME CONSTRAINT "vital_sign_measurements_recorded_by_user_id_users_id_fk" TO "observations_recorded_by_user_id_users_id_fk";--> statement-breakpoint
ALTER TABLE "observations" RENAME CONSTRAINT "fk_vital_sign_measurements_patient_id" TO "fk_observations_patient_id";--> statement-breakpoint
ALTER TABLE "observations" RENAME CONSTRAINT "fk_vital_sign_measurements_encounter_id" TO "fk_observations_encounter_id";--> statement-breakpoint
ALTER TABLE "observations" RENAME CONSTRAINT "fk_vital_sign_measurements_clinical_record_id" TO "fk_observations_clinical_record_id";--> statement-breakpoint
ALTER TABLE "observations" RENAME CONSTRAINT "fk_vital_sign_measurements_triage_id" TO "fk_observations_triage_id";--> statement-breakpoint
ALTER TABLE "observations" RENAME CONSTRAINT "fk_vital_sign_measurements_supersedes_id" TO "fk_observations_supersedes_id";--> statement-breakpoint
ALTER INDEX "idx_vital_sign_measurements_clinical_record" RENAME TO "idx_observations_clinical_record";--> statement-breakpoint
ALTER INDEX "idx_vital_sign_measurements_triage" RENAME TO "idx_observations_triage";--> statement-breakpoint
ALTER TRIGGER "trg_vital_sign_measurements_append_only" ON "observations" RENAME TO "trg_observations_append_only";--> statement-breakpoint
ALTER TRIGGER "trg_vital_sign_measurements_no_truncate" ON "observations" RENAME TO "trg_observations_no_truncate";--> statement-breakpoint

-- 3. `code` becomes a key of the catalog. The per-code range CHECK and the old series index name the
-- enum, so they go first; the insert trigger below replaces the CHECK. ALTER COLUMN TYPE rewrites the
-- table without firing row triggers, so the append-only trigger does not refuse it.
ALTER TABLE "observations" DROP CONSTRAINT "chk_vital_sign_measurements_value_range";--> statement-breakpoint
DROP INDEX "idx_vital_sign_measurements_patient_code";--> statement-breakpoint
ALTER TABLE "observations" ALTER COLUMN "code" SET DATA TYPE varchar(40) USING "code"::text;--> statement-breakpoint
DROP TYPE "public"."vital_sign_code";--> statement-breakpoint
ALTER TABLE "observations" ADD CONSTRAINT "observations_code_observation_codes_code_fk" FOREIGN KEY ("code") REFERENCES "public"."observation_codes"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint

-- 4. The new columns, all nullable or with a default: metadata only.
ALTER TABLE "observations" ADD COLUMN "exam_order_id" uuid;--> statement-breakpoint
ALTER TABLE "observations" ADD COLUMN "value_text" text;--> statement-breakpoint
ALTER TABLE "observations" ADD COLUMN "value_code" varchar(40);--> statement-breakpoint
ALTER TABLE "observations" ADD COLUMN "value_date" date;--> statement-breakpoint
ALTER TABLE "observations" ADD COLUMN "reference_low" numeric(7, 2);--> statement-breakpoint
ALTER TABLE "observations" ADD COLUMN "reference_high" numeric(7, 2);--> statement-breakpoint
ALTER TABLE "observations" ADD COLUMN "reference_text" varchar(200);--> statement-breakpoint
ALTER TABLE "observations" ADD COLUMN "interpretation" "observation_interpretation";--> statement-breakpoint
ALTER TABLE "observations" ADD COLUMN "qualifier" varchar(120);--> statement-breakpoint
ALTER TABLE "observations" ADD COLUMN "effective_date_precision" "effective_date_precision" DEFAULT 'INSTANT' NOT NULL;--> statement-breakpoint
ALTER TABLE "exam_orders" ADD CONSTRAINT "uq_exam_orders_clinic_id_id" UNIQUE("clinic_id","id");--> statement-breakpoint
ALTER TABLE "observations" ADD CONSTRAINT "fk_observations_exam_order_id" FOREIGN KEY ("clinic_id","exam_order_id") REFERENCES "public"."exam_orders"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint

-- 5. Exactly one value (none only in a retraction) and exactly one origin.
ALTER TABLE "observations" DROP CONSTRAINT "chk_vital_sign_measurements_retraction";--> statement-breakpoint
ALTER TABLE "observations" DROP CONSTRAINT "chk_vital_sign_measurements_one_origin";--> statement-breakpoint
ALTER TABLE "observations" ADD CONSTRAINT "chk_observations_value" CHECK (num_nonnulls("observations"."value", "observations"."value_text", "observations"."value_code", "observations"."value_date") = 1 OR (num_nonnulls("observations"."value", "observations"."value_text", "observations"."value_code", "observations"."value_date") = 0 AND "observations"."supersedes_id" IS NOT NULL));--> statement-breakpoint
ALTER TABLE "observations" ADD CONSTRAINT "chk_observations_one_origin" CHECK (num_nonnulls("observations"."triage_id", "observations"."clinical_record_id", "observations"."exam_order_id") = 1);--> statement-breakpoint

-- 6. Indexes that start with clinic_id: the time series of a code, and the values of an exam order.
CREATE INDEX "idx_observations_patient_code_measured" ON "observations" USING btree ("clinic_id","patient_id","code","measured_at" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "idx_observations_exam_order" ON "observations" USING btree ("clinic_id","exam_order_id");--> statement-breakpoint
-- "Not superseded by a correction" probes this index per row instead of scanning the clinic's rows.
CREATE INDEX "idx_observations_supersedes" ON "observations" USING btree ("clinic_id","supersedes_id");--> statement-breakpoint

-- 7. A CHECK cannot read the catalog: the value is checked against its code before every insert.
-- Errors use check_violation (23514), as the CHECK of 0038 did. An unknown code passes here and fails
-- on the foreign key. A retraction (no value) carries nothing to check.
CREATE FUNCTION validate_observation_value()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public, pg_temp
AS $$
DECLARE
  catalog observation_codes%ROWTYPE;
BEGIN
  SELECT * INTO catalog FROM observation_codes WHERE code = NEW.code;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;
  IF NOT catalog.is_active THEN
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
--> statement-breakpoint
CREATE TRIGGER trg_observations_validate_value
  BEFORE INSERT ON observations
  FOR EACH ROW
  EXECUTE FUNCTION validate_observation_value();
