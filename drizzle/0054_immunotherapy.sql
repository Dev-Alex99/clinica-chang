-- Spec 04, ticket 12 (D1, D7): allergen immunotherapy, applied by the doctor (OD8).
CREATE TYPE "public"."immunotherapy_arm" AS ENUM('LEFT', 'RIGHT');--> statement-breakpoint
CREATE TYPE "public"."immunotherapy_course_status" AS ENUM('ACTIVE', 'PAUSED', 'COMPLETED', 'STOPPED');--> statement-breakpoint
CREATE TYPE "public"."immunotherapy_phase" AS ENUM('INDUCTION', 'MAINTENANCE');--> statement-breakpoint
CREATE TYPE "public"."immunotherapy_reaction_grade" AS ENUM('NONE', 'LOCAL', 'SYSTEMIC');--> statement-breakpoint
CREATE TABLE "immunotherapy_courses" (
	"id" uuid PRIMARY KEY NOT NULL,
	"clinic_id" uuid DEFAULT app_current_clinic_id() NOT NULL,
	"patient_id" uuid NOT NULL,
	"allergens" varchar(300) NOT NULL,
	"manufacturer" varchar(120) NOT NULL,
	"lot_number" varchar(60) NOT NULL,
	"concentration" varchar(60) NOT NULL,
	"phase" "immunotherapy_phase" NOT NULL,
	"schedule_description" varchar(300),
	"interval_days" smallint NOT NULL,
	"status" "immunotherapy_course_status" DEFAULT 'ACTIVE' NOT NULL,
	"started_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_immunotherapy_courses_clinic_id_id" UNIQUE("clinic_id","id"),
	CONSTRAINT "chk_immunotherapy_courses_interval_days" CHECK ("immunotherapy_courses"."interval_days" BETWEEN 1 AND 120),
	CONSTRAINT "chk_immunotherapy_courses_allergens" CHECK (char_length(btrim("immunotherapy_courses"."allergens")) > 0)
);
--> statement-breakpoint
CREATE TABLE "immunotherapy_dose_reactions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"clinic_id" uuid DEFAULT app_current_clinic_id() NOT NULL,
	"dose_id" uuid NOT NULL,
	"patient_id" uuid NOT NULL,
	"grade" "immunotherapy_reaction_grade" NOT NULL,
	"detail" text,
	"recorded_by_user_id" uuid NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_immunotherapy_dose_reactions_clinic_id_id" UNIQUE("clinic_id","id"),
	CONSTRAINT "uq_immunotherapy_dose_reactions_dose" UNIQUE("clinic_id","dose_id"),
	CONSTRAINT "chk_immunotherapy_dose_reactions_detail" CHECK (("immunotherapy_dose_reactions"."grade" = 'NONE' AND "immunotherapy_dose_reactions"."detail" IS NULL) OR ("immunotherapy_dose_reactions"."grade" <> 'NONE' AND char_length(btrim("immunotherapy_dose_reactions"."detail")) > 0))
);
--> statement-breakpoint
CREATE TABLE "immunotherapy_doses" (
	"id" uuid PRIMARY KEY NOT NULL,
	"clinic_id" uuid DEFAULT app_current_clinic_id() NOT NULL,
	"course_id" uuid NOT NULL,
	"patient_id" uuid NOT NULL,
	"encounter_id" uuid NOT NULL,
	"dose_number" integer NOT NULL,
	"administered_at" timestamp with time zone NOT NULL,
	"dose_ml" numeric(4, 2) NOT NULL,
	"arm" "immunotherapy_arm" NOT NULL,
	"lot_number" varchar(60) NOT NULL,
	"concentration" varchar(60) NOT NULL,
	"phase" "immunotherapy_phase" NOT NULL,
	"administered_by_professional_id" uuid NOT NULL,
	"recorded_by_user_id" uuid NOT NULL,
	"observation_ends_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_immunotherapy_doses_clinic_id_id" UNIQUE("clinic_id","id"),
	CONSTRAINT "uq_immunotherapy_doses_course_number" UNIQUE("clinic_id","course_id","dose_number"),
	CONSTRAINT "chk_immunotherapy_doses_number" CHECK ("immunotherapy_doses"."dose_number" >= 1),
	CONSTRAINT "chk_immunotherapy_doses_ml" CHECK ("immunotherapy_doses"."dose_ml" > 0 AND "immunotherapy_doses"."dose_ml" <= 5),
	CONSTRAINT "chk_immunotherapy_doses_observation" CHECK ("immunotherapy_doses"."observation_ends_at" >= "immunotherapy_doses"."administered_at")
);
--> statement-breakpoint
ALTER TABLE "immunotherapy_courses" ADD CONSTRAINT "immunotherapy_courses_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "immunotherapy_courses" ADD CONSTRAINT "immunotherapy_courses_started_by_user_id_users_id_fk" FOREIGN KEY ("started_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "immunotherapy_courses" ADD CONSTRAINT "fk_immunotherapy_courses_patient_id" FOREIGN KEY ("clinic_id","patient_id") REFERENCES "public"."patients"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "immunotherapy_dose_reactions" ADD CONSTRAINT "immunotherapy_dose_reactions_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "immunotherapy_dose_reactions" ADD CONSTRAINT "immunotherapy_dose_reactions_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "immunotherapy_dose_reactions" ADD CONSTRAINT "fk_immunotherapy_dose_reactions_dose_id" FOREIGN KEY ("clinic_id","dose_id") REFERENCES "public"."immunotherapy_doses"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "immunotherapy_dose_reactions" ADD CONSTRAINT "fk_immunotherapy_dose_reactions_patient_id" FOREIGN KEY ("clinic_id","patient_id") REFERENCES "public"."patients"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "immunotherapy_doses" ADD CONSTRAINT "immunotherapy_doses_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "immunotherapy_doses" ADD CONSTRAINT "immunotherapy_doses_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "immunotherapy_doses" ADD CONSTRAINT "fk_immunotherapy_doses_course_id" FOREIGN KEY ("clinic_id","course_id") REFERENCES "public"."immunotherapy_courses"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "immunotherapy_doses" ADD CONSTRAINT "fk_immunotherapy_doses_patient_id" FOREIGN KEY ("clinic_id","patient_id") REFERENCES "public"."patients"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "immunotherapy_doses" ADD CONSTRAINT "fk_immunotherapy_doses_encounter_id" FOREIGN KEY ("clinic_id","encounter_id") REFERENCES "public"."encounters"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "immunotherapy_doses" ADD CONSTRAINT "fk_immunotherapy_doses_administered_by" FOREIGN KEY ("clinic_id","administered_by_professional_id") REFERENCES "public"."professionals"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_immunotherapy_courses_patient" ON "immunotherapy_courses" USING btree ("clinic_id","patient_id");--> statement-breakpoint
CREATE INDEX "idx_immunotherapy_doses_professional_observation" ON "immunotherapy_doses" USING btree ("clinic_id","administered_by_professional_id","observation_ends_at");--> statement-breakpoint

-- Custom SQL: clinic tables like any other, with the canonical policies.
CALL enable_tenant_isolation('immunotherapy_courses');
--> statement-breakpoint
CALL enable_tenant_isolation('immunotherapy_doses');
--> statement-breakpoint
CALL enable_tenant_isolation('immunotherapy_dose_reactions');
--> statement-breakpoint

-- Append-only: a dose is never edited, and its reaction is an event row of its own
-- (CODING_STANDARDS §3.2, §3.3).
CREATE TRIGGER trg_immunotherapy_doses_append_only
  BEFORE UPDATE OR DELETE ON immunotherapy_doses
  FOR EACH ROW
  EXECUTE FUNCTION prevent_append_only_mutation();
--> statement-breakpoint
CREATE TRIGGER trg_immunotherapy_doses_no_truncate
  BEFORE TRUNCATE ON immunotherapy_doses
  FOR EACH STATEMENT
  EXECUTE FUNCTION prevent_append_only_mutation();
--> statement-breakpoint
CREATE TRIGGER trg_immunotherapy_dose_reactions_append_only
  BEFORE UPDATE OR DELETE ON immunotherapy_dose_reactions
  FOR EACH ROW
  EXECUTE FUNCTION prevent_append_only_mutation();
--> statement-breakpoint
CREATE TRIGGER trg_immunotherapy_dose_reactions_no_truncate
  BEFORE TRUNCATE ON immunotherapy_dose_reactions
  FOR EACH STATEMENT
  EXECUTE FUNCTION prevent_append_only_mutation();
--> statement-breakpoint

-- Least privilege (0033): listed in src/test/app-role-privileges.ts. A course is never deleted.
GRANT SELECT, INSERT, UPDATE ON immunotherapy_courses TO clinica_chang_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON immunotherapy_doses, immunotherapy_dose_reactions TO clinica_chang_app;
