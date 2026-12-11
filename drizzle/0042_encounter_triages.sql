CREATE TABLE "encounter_triages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"clinic_id" uuid DEFAULT app_current_clinic_id() NOT NULL,
	"encounter_id" uuid NOT NULL,
	"patient_id" uuid NOT NULL,
	"chief_complaint" varchar(500) NOT NULL,
	"recorded_by_user_id" uuid NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"locked_at" timestamp with time zone,
	CONSTRAINT "uq_encounter_triages_clinic_id_id" UNIQUE("clinic_id","id"),
	CONSTRAINT "uq_encounter_triages_encounter" UNIQUE("clinic_id","encounter_id"),
	CONSTRAINT "chk_encounter_triages_chief_complaint_length" CHECK (char_length(btrim("encounter_triages"."chief_complaint")) BETWEEN 1 AND 500)
);
--> statement-breakpoint
ALTER TABLE "vital_sign_measurements" ALTER COLUMN "clinical_record_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "vital_sign_measurements" ALTER COLUMN "value" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "clinics" ADD COLUMN "reception_pre_triage_enabled" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "vital_sign_measurements" ADD COLUMN "triage_id" uuid;--> statement-breakpoint
ALTER TABLE "encounter_triages" ADD CONSTRAINT "encounter_triages_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "encounter_triages" ADD CONSTRAINT "encounter_triages_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "encounter_triages" ADD CONSTRAINT "fk_encounter_triages_encounter_id" FOREIGN KEY ("clinic_id","encounter_id") REFERENCES "public"."encounters"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "encounter_triages" ADD CONSTRAINT "fk_encounter_triages_patient_id" FOREIGN KEY ("clinic_id","patient_id") REFERENCES "public"."patients"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vital_sign_measurements" ADD CONSTRAINT "fk_vital_sign_measurements_triage_id" FOREIGN KEY ("clinic_id","triage_id") REFERENCES "public"."encounter_triages"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_vital_sign_measurements_triage" ON "vital_sign_measurements" USING btree ("clinic_id","triage_id");--> statement-breakpoint
ALTER TABLE "vital_sign_measurements" ADD CONSTRAINT "chk_vital_sign_measurements_retraction" CHECK ("vital_sign_measurements"."value" IS NOT NULL OR "vital_sign_measurements"."supersedes_id" IS NOT NULL);--> statement-breakpoint
ALTER TABLE "vital_sign_measurements" ADD CONSTRAINT "chk_vital_sign_measurements_one_origin" CHECK (num_nonnulls("vital_sign_measurements"."triage_id", "vital_sign_measurements"."clinical_record_id") = 1);--> statement-breakpoint

-- Custom SQL (spec 03, ticket 07): a clinic table like any other, with the canonical policies.
CALL enable_tenant_isolation('encounter_triages');
--> statement-breakpoint

-- Once the consultation starts (locked_at set by transitionEncounter) the triage is frozen, for
-- the schema owner too. Its vital signs are append-only measurements already.
CREATE OR REPLACE FUNCTION prevent_locked_triage_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' OR OLD.locked_at IS NOT NULL THEN
    RAISE EXCEPTION 'Triage in table "%" (id=%) is locked and cannot be %d',
      TG_TABLE_NAME, OLD.id, LOWER(TG_OP)
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_encounter_triages_locked
  BEFORE UPDATE OR DELETE ON encounter_triages
  FOR EACH ROW
  EXECUTE FUNCTION prevent_locked_triage_mutation();
--> statement-breakpoint

-- Least privilege (0033): listed in src/test/app-role-privileges.ts. Never deleted.
GRANT SELECT, INSERT, UPDATE ON encounter_triages TO clinica_chang_app;
