CREATE TYPE "public"."vital_sign_code" AS ENUM('BP_SYSTOLIC', 'BP_DIASTOLIC', 'HEART_RATE', 'RESPIRATORY_RATE', 'TEMPERATURE', 'SPO2', 'WEIGHT', 'HEIGHT', 'CAPILLARY_GLUCOSE', 'HEAD_CIRCUMFERENCE');--> statement-breakpoint
CREATE TYPE "public"."vital_sign_source" AS ENUM('TRIAGE', 'CONSULTATION');--> statement-breakpoint
CREATE TABLE "vital_sign_measurements" (
	"id" uuid PRIMARY KEY NOT NULL,
	"clinic_id" uuid DEFAULT app_current_clinic_id() NOT NULL,
	"patient_id" uuid NOT NULL,
	"encounter_id" uuid NOT NULL,
	"clinical_record_id" uuid NOT NULL,
	"code" "vital_sign_code" NOT NULL,
	"value" numeric(7, 2) NOT NULL,
	"unit" varchar(20) NOT NULL,
	"measured_at" timestamp with time zone NOT NULL,
	"source" "vital_sign_source" NOT NULL,
	"recorded_by_user_id" uuid NOT NULL,
	"supersedes_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_vital_sign_measurements_clinic_id_id" UNIQUE("clinic_id","id"),
	CONSTRAINT "chk_vital_sign_measurements_value_range" CHECK (("code" = 'BP_SYSTOLIC' AND "value" BETWEEN 30 AND 350) OR ("code" = 'BP_DIASTOLIC' AND "value" BETWEEN 20 AND 250) OR ("code" = 'HEART_RATE' AND "value" BETWEEN 20 AND 300) OR ("code" = 'RESPIRATORY_RATE' AND "value" BETWEEN 4 AND 80) OR ("code" = 'TEMPERATURE' AND "value" BETWEEN 30 AND 45) OR ("code" = 'SPO2' AND "value" BETWEEN 50 AND 100) OR ("code" = 'WEIGHT' AND "value" BETWEEN 0.2 AND 500) OR ("code" = 'HEIGHT' AND "value" BETWEEN 20 AND 300) OR ("code" = 'CAPILLARY_GLUCOSE' AND "value" BETWEEN 10 AND 1000) OR ("code" = 'HEAD_CIRCUMFERENCE' AND "value" BETWEEN 20 AND 70))
);
--> statement-breakpoint
ALTER TABLE "vital_sign_measurements" ADD CONSTRAINT "vital_sign_measurements_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vital_sign_measurements" ADD CONSTRAINT "vital_sign_measurements_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vital_sign_measurements" ADD CONSTRAINT "fk_vital_sign_measurements_patient_id" FOREIGN KEY ("clinic_id","patient_id") REFERENCES "public"."patients"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vital_sign_measurements" ADD CONSTRAINT "fk_vital_sign_measurements_encounter_id" FOREIGN KEY ("clinic_id","encounter_id") REFERENCES "public"."encounters"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vital_sign_measurements" ADD CONSTRAINT "fk_vital_sign_measurements_clinical_record_id" FOREIGN KEY ("clinic_id","clinical_record_id") REFERENCES "public"."clinical_records"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vital_sign_measurements" ADD CONSTRAINT "fk_vital_sign_measurements_supersedes_id" FOREIGN KEY ("clinic_id","supersedes_id") REFERENCES "public"."vital_sign_measurements"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_vital_sign_measurements_patient_code" ON "vital_sign_measurements" USING btree ("patient_id","code","measured_at");--> statement-breakpoint
CREATE INDEX "idx_vital_sign_measurements_clinical_record" ON "vital_sign_measurements" USING btree ("clinical_record_id");--> statement-breakpoint

-- Custom SQL (spec 03, ticket 05): a clinic table like any other, with the canonical policies.
CALL enable_tenant_isolation('vital_sign_measurements');
--> statement-breakpoint

-- Append-only: a correction is a new row with supersedes_id (CODING_STANDARDS §3.2, §3.3).
CREATE TRIGGER trg_vital_sign_measurements_append_only
  BEFORE UPDATE OR DELETE ON vital_sign_measurements
  FOR EACH ROW
  EXECUTE FUNCTION prevent_append_only_mutation();
--> statement-breakpoint
CREATE TRIGGER trg_vital_sign_measurements_no_truncate
  BEFORE TRUNCATE ON vital_sign_measurements
  FOR EACH STATEMENT
  EXECUTE FUNCTION prevent_append_only_mutation();
--> statement-breakpoint

-- Least privilege (0033): listed in src/test/app-role-privileges.ts.
GRANT SELECT, INSERT ON vital_sign_measurements TO clinica_chang_app;
--> statement-breakpoint

-- Backfill: one CONSULTATION row per vital sign of every prontuário already signed, from
-- vital_signs or, when it is null, from the vitals of the Clínica Geral payload. Only INSERTs into
-- the new table: no signed record is touched, so their triggers never fire and content_hash holds.
-- Values that are not numbers in their code's range are left out, as the signature does.
INSERT INTO vital_sign_measurements (
  id, clinic_id, patient_id, encounter_id, clinical_record_id, code, value, unit,
  measured_at, source, recorded_by_user_id, created_at
)
SELECT
  gen_random_uuid(), r.clinic_id, r.patient_id, r.encounter_id, r.id, c.code::vital_sign_code,
  (snapshot.vitals ->> c.field)::numeric, c.unit, r.signed_at, 'CONSULTATION', p.user_id, now()
FROM clinical_records r
JOIN professionals p ON p.clinic_id = r.clinic_id AND p.id = r.professional_id
CROSS JOIN LATERAL (
  SELECT CASE
    WHEN jsonb_typeof(r.vital_signs) = 'object' THEN r.vital_signs
    WHEN r.specialty_payload ->> 'specialty' = 'CLINICA_GERAL'
      AND jsonb_typeof(r.specialty_payload -> 'vitals') = 'object' THEN r.specialty_payload -> 'vitals'
  END AS vitals
) snapshot
CROSS JOIN (
  VALUES
    ('BP_SYSTOLIC', 'bpSystolic', 'mm[Hg]', 30, 350),
    ('BP_DIASTOLIC', 'bpDiastolic', 'mm[Hg]', 20, 250),
    ('HEART_RATE', 'heartRate', '/min', 20, 300),
    ('RESPIRATORY_RATE', 'respiratoryRate', '/min', 4, 80),
    ('TEMPERATURE', 'temperatureC', 'Cel', 30, 45),
    ('SPO2', 'spo2', '%', 50, 100),
    ('WEIGHT', 'weightKg', 'kg', 0.2, 500),
    ('HEIGHT', 'heightCm', 'cm', 20, 300),
    ('CAPILLARY_GLUCOSE', 'capillaryGlucoseMgDl', 'mg/dL', 10, 1000),
    ('HEAD_CIRCUMFERENCE', 'headCircumferenceCm', 'cm', 20, 70)
) AS c(code, field, unit, min_value, max_value)
WHERE r.status = 'SIGNED'
  AND jsonb_typeof(snapshot.vitals -> c.field) = 'number'
  AND (snapshot.vitals ->> c.field)::numeric BETWEEN c.min_value AND c.max_value
ORDER BY r.signed_at, r.id, c.code;
