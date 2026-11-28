CREATE TYPE "public"."allergy_category" AS ENUM('MEDICATION', 'FOOD', 'ENVIRONMENTAL', 'LATEX', 'CONTRAST', 'OTHER');--> statement-breakpoint
CREATE TYPE "public"."allergy_severity" AS ENUM('MILD', 'MODERATE', 'SEVERE', 'LIFE_THREATENING');--> statement-breakpoint
CREATE TYPE "public"."allergy_status" AS ENUM('ACTIVE', 'RESOLVED', 'REFUTED');--> statement-breakpoint
CREATE TYPE "public"."appointment_status" AS ENUM('SCHEDULED', 'CONFIRMED', 'CHECKED_IN', 'CANCELLED', 'NO_SHOW', 'COMPLETED');--> statement-breakpoint
CREATE TYPE "public"."appointment_type" AS ENUM('FIRST_VISIT', 'FOLLOW_UP', 'EXAM', 'PROCEDURE', 'WALK_IN');--> statement-breakpoint
CREATE TYPE "public"."attachment_category" AS ENUM('ULTRASOUND_IMAGE', 'EXTERNAL_EXAM', 'CONSENT_FORM', 'OTHER');--> statement-breakpoint
CREATE TYPE "public"."biological_sex" AS ENUM('FEMALE', 'MALE', 'INTERSEX', 'UNKNOWN');--> statement-breakpoint
CREATE TYPE "public"."clinical_document_type" AS ENUM('PRESCRIPTION', 'MEDICAL_CERTIFICATE', 'REFERRAL', 'EXAM_REQUEST', 'ULTRASOUND_REPORT', 'PSYCHOLOGY_DECLARATION');--> statement-breakpoint
CREATE TYPE "public"."clinical_record_status" AS ENUM('DRAFT', 'SIGNED');--> statement-breakpoint
CREATE TYPE "public"."condition_status" AS ENUM('ACTIVE', 'REMISSION', 'RESOLVED');--> statement-breakpoint
CREATE TYPE "public"."council_type" AS ENUM('CRM', 'CRP', 'CRO', 'CREFITO', 'CRN');--> statement-breakpoint
CREATE TYPE "public"."encounter_priority" AS ENUM('NORMAL', 'PRIORITY_LEGAL', 'URGENT');--> statement-breakpoint
CREATE TYPE "public"."encounter_status" AS ENUM('WAITING', 'CALLED', 'IN_PROGRESS', 'FINISHED', 'CANCELLED', 'NO_SHOW');--> statement-breakpoint
CREATE TYPE "public"."race_color" AS ENUM('BRANCA', 'PRETA', 'PARDA', 'AMARELA', 'INDIGENA', 'UNINFORMED');--> statement-breakpoint
CREATE TYPE "public"."record_domain" AS ENUM('MEDICAL', 'PSYCHOLOGY');--> statement-breakpoint
CREATE TYPE "public"."room_type" AS ENUM('GENERAL', 'ULTRASOUND', 'PSYCHOLOGY', 'PROCEDURE');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('SECRETARY', 'DOCTOR', 'PSYCHOLOGIST', 'ADMIN');--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"token_hash" char(64) NOT NULL,
	"ip_address" "inet",
	"user_agent" text,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sessions_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "user_roles" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"role" "user_role" NOT NULL,
	"granted_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY NOT NULL,
	"email" varchar(255) NOT NULL,
	"password_hash" text NOT NULL,
	"full_name" text NOT NULL,
	"phone" varchar(20),
	"mfa_enabled" boolean DEFAULT false NOT NULL,
	"mfa_secret_enc" "bytea",
	"is_active" boolean DEFAULT true NOT NULL,
	"last_login_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "professional_schedules" (
	"id" uuid PRIMARY KEY NOT NULL,
	"professional_id" uuid NOT NULL,
	"specialty_id" uuid,
	"room_id" uuid,
	"day_of_week" smallint NOT NULL,
	"start_time" time NOT NULL,
	"end_time" time NOT NULL,
	"slot_duration_min" smallint DEFAULT 30 NOT NULL,
	"valid_from" date DEFAULT CURRENT_DATE NOT NULL,
	"valid_until" date,
	"is_active" boolean DEFAULT true NOT NULL,
	CONSTRAINT "chk_prof_schedules_day_of_week" CHECK ("professional_schedules"."day_of_week" BETWEEN 0 AND 6),
	CONSTRAINT "chk_prof_schedules_time_range" CHECK ("professional_schedules"."end_time" > "professional_schedules"."start_time")
);
--> statement-breakpoint
CREATE TABLE "professional_specialties" (
	"professional_id" uuid NOT NULL,
	"specialty_id" uuid NOT NULL,
	"is_primary" boolean DEFAULT false NOT NULL,
	CONSTRAINT "professional_specialties_professional_id_specialty_id_pk" PRIMARY KEY("professional_id","specialty_id")
);
--> statement-breakpoint
CREATE TABLE "professionals" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"council_type" "council_type" NOT NULL,
	"council_number" varchar(20) NOT NULL,
	"council_uf" char(2) DEFAULT 'BA' NOT NULL,
	"rqe_number" varchar(20),
	"cbo_code" varchar(10) NOT NULL,
	"cns_professional" char(15),
	"default_room_id" uuid,
	"signature_title_pt" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "professionals_user_id_unique" UNIQUE("user_id")
);
--> statement-breakpoint
CREATE TABLE "rooms" (
	"id" uuid PRIMARY KEY NOT NULL,
	"code" varchar(20) NOT NULL,
	"name_pt" text NOT NULL,
	"room_type" "room_type" DEFAULT 'GENERAL' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rooms_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "specialties" (
	"id" uuid PRIMARY KEY NOT NULL,
	"code" varchar(40) NOT NULL,
	"name_pt" text NOT NULL,
	"record_domain" "record_domain" NOT NULL,
	"payload_schema_key" varchar(60),
	"default_duration_min" smallint DEFAULT 30 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "specialties_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "ciap2_codes" (
	"code" varchar(10) PRIMARY KEY NOT NULL,
	"description_pt" text NOT NULL,
	"chapter" char(1) NOT NULL,
	"component" smallint NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cid10_codes" (
	"code" varchar(10) PRIMARY KEY NOT NULL,
	"description_pt" text NOT NULL,
	"category" varchar(10),
	"is_active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE "patient_allergies" (
	"id" uuid PRIMARY KEY NOT NULL,
	"patient_id" uuid NOT NULL,
	"category" "allergy_category" NOT NULL,
	"substance" text NOT NULL,
	"reaction" text,
	"severity" "allergy_severity" NOT NULL,
	"status" "allergy_status" DEFAULT 'ACTIVE' NOT NULL,
	"recorded_by" uuid NOT NULL,
	"recorded_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "patient_conditions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"patient_id" uuid NOT NULL,
	"cid10_code" varchar(10),
	"ciap2_code" varchar(10),
	"description" text NOT NULL,
	"clinical_status" "condition_status" DEFAULT 'ACTIVE' NOT NULL,
	"onset_date" date,
	"notes" text,
	"recorded_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "patients" (
	"id" uuid PRIMARY KEY NOT NULL,
	"cpf" char(11),
	"cns" char(15),
	"full_name" text NOT NULL,
	"social_name" text,
	"birth_date" date NOT NULL,
	"biological_sex" "biological_sex" NOT NULL,
	"gender_identity" varchar(30),
	"race_color" "race_color" DEFAULT 'UNINFORMED' NOT NULL,
	"mother_name" text,
	"nationality_code" char(3) DEFAULT 'BRA' NOT NULL,
	"marital_status" varchar(20),
	"occupation" text,
	"phone" varchar(20) NOT NULL,
	"phone_is_whatsapp" boolean DEFAULT true NOT NULL,
	"email" varchar(255),
	"address_cep" char(8),
	"address_street" text,
	"address_number" varchar(20),
	"address_complement" text,
	"address_neighborhood" text,
	"address_city" text,
	"address_ibge_code" char(7),
	"address_uf" char(2) DEFAULT 'BA',
	"guardian_name" text,
	"guardian_cpf" char(11),
	"guardian_relationship" varchar(30),
	"emergency_contact_name" text,
	"emergency_contact_phone" varchar(20),
	"is_active" boolean DEFAULT true NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_patients_cpf_format" CHECK ("patients"."cpf" IS NULL OR "patients"."cpf" ~ '^[0-9]{11}$'),
	CONSTRAINT "chk_patients_cns_format" CHECK ("patients"."cns" IS NULL OR "patients"."cns" ~ '^[0-9]{15}$'),
	CONSTRAINT "chk_patients_cep_format" CHECK ("patients"."address_cep" IS NULL OR "patients"."address_cep" ~ '^[0-9]{8}$'),
	CONSTRAINT "chk_patients_ibge_format" CHECK ("patients"."address_ibge_code" IS NULL OR "patients"."address_ibge_code" ~ '^[0-9]{7}$'),
	CONSTRAINT "chk_patients_guardian_cpf_format" CHECK ("patients"."guardian_cpf" IS NULL OR "patients"."guardian_cpf" ~ '^[0-9]{11}$')
);
--> statement-breakpoint
CREATE TABLE "appointments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"patient_id" uuid NOT NULL,
	"professional_id" uuid NOT NULL,
	"specialty_id" uuid NOT NULL,
	"room_id" uuid,
	"scheduled_start" timestamp with time zone NOT NULL,
	"scheduled_end" timestamp with time zone NOT NULL,
	"appointment_type" "appointment_type" DEFAULT 'FIRST_VISIT' NOT NULL,
	"status" "appointment_status" DEFAULT 'SCHEDULED' NOT NULL,
	"notes_reception" text,
	"cancellation_reason" text,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "chk_appointments_time_range" CHECK ("appointments"."scheduled_end" > "appointments"."scheduled_start")
);
--> statement-breakpoint
CREATE TABLE "encounters" (
	"id" uuid PRIMARY KEY NOT NULL,
	"appointment_id" uuid,
	"patient_id" uuid NOT NULL,
	"professional_id" uuid NOT NULL,
	"specialty_id" uuid NOT NULL,
	"room_id" uuid NOT NULL,
	"queue_number" varchar(16) NOT NULL,
	"priority_level" "encounter_priority" DEFAULT 'NORMAL' NOT NULL,
	"status" "encounter_status" DEFAULT 'WAITING' NOT NULL,
	"checked_in_at" timestamp with time zone DEFAULT now() NOT NULL,
	"called_at" timestamp with time zone,
	"started_at" timestamp with time zone,
	"finished_at" timestamp with time zone,
	"checked_in_by" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "encounters_appointment_id_unique" UNIQUE("appointment_id")
);
--> statement-breakpoint
CREATE TABLE "attachments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"patient_id" uuid NOT NULL,
	"encounter_id" uuid,
	"clinical_record_id" uuid,
	"category" "attachment_category" NOT NULL,
	"file_name" text NOT NULL,
	"mime_type" varchar(100) NOT NULL,
	"size_bytes" bigint NOT NULL,
	"storage_bucket" varchar(100) NOT NULL,
	"storage_key" text NOT NULL,
	"sha256_checksum" char(64) NOT NULL,
	"uploaded_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "attachments_storage_key_unique" UNIQUE("storage_key"),
	CONSTRAINT "chk_attachments_size_positive" CHECK ("attachments"."size_bytes" > 0)
);
--> statement-breakpoint
CREATE TABLE "clinical_documents" (
	"id" uuid PRIMARY KEY NOT NULL,
	"encounter_id" uuid NOT NULL,
	"patient_id" uuid NOT NULL,
	"professional_id" uuid NOT NULL,
	"document_type" "clinical_document_type" NOT NULL,
	"payload" jsonb NOT NULL,
	"verification_code" varchar(24) NOT NULL,
	"pdf_storage_key" text,
	"pdf_sha256" char(64),
	"issued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	"revocation_reason" text,
	CONSTRAINT "clinical_documents_verification_code_unique" UNIQUE("verification_code")
);
--> statement-breakpoint
CREATE TABLE "clinical_record_addendums" (
	"id" uuid PRIMARY KEY NOT NULL,
	"clinical_record_id" uuid NOT NULL,
	"author_professional_id" uuid NOT NULL,
	"reason" varchar(120) NOT NULL,
	"content" text NOT NULL,
	"content_hash" char(64) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "clinical_records" (
	"id" uuid PRIMARY KEY NOT NULL,
	"encounter_id" uuid NOT NULL,
	"patient_id" uuid NOT NULL,
	"professional_id" uuid NOT NULL,
	"specialty_id" uuid NOT NULL,
	"subjective" text,
	"objective" text,
	"assessment" text,
	"plan" text,
	"vital_signs" jsonb,
	"primary_cid10_code" varchar(10),
	"secondary_cid10_codes" varchar(10)[] DEFAULT '{}'::varchar[] NOT NULL,
	"ciap2_codes" varchar(10)[] DEFAULT '{}'::varchar[] NOT NULL,
	"schema_version" varchar(60) NOT NULL,
	"specialty_payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"status" "clinical_record_status" DEFAULT 'DRAFT' NOT NULL,
	"signed_at" timestamp with time zone,
	"content_hash" char(64),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinical_records_encounter_id_unique" UNIQUE("encounter_id"),
	CONSTRAINT "chk_clinical_records_sign_consistency" CHECK (("clinical_records"."status" = 'DRAFT' AND "clinical_records"."signed_at" IS NULL AND "clinical_records"."content_hash" IS NULL) OR ("clinical_records"."status" = 'SIGNED' AND "clinical_records"."signed_at" IS NOT NULL AND "clinical_records"."content_hash" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "psychology_record_addendums" (
	"id" uuid PRIMARY KEY NOT NULL,
	"psychology_record_id" uuid NOT NULL,
	"psychologist_id" uuid NOT NULL,
	"encrypted_content" "bytea" NOT NULL,
	"encryption_iv" "bytea" NOT NULL,
	"encryption_auth_tag" "bytea" NOT NULL,
	"encryption_key_id" varchar(100) NOT NULL,
	"content_hash" char(64) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "psychology_records" (
	"id" uuid PRIMARY KEY NOT NULL,
	"encounter_id" uuid NOT NULL,
	"patient_id" uuid NOT NULL,
	"psychologist_id" uuid NOT NULL,
	"session_number" integer,
	"encrypted_payload" "bytea" NOT NULL,
	"encryption_iv" "bytea" NOT NULL,
	"encryption_auth_tag" "bytea" NOT NULL,
	"encryption_key_id" varchar(100) NOT NULL,
	"multidisciplinary_summary" text,
	"status" "clinical_record_status" DEFAULT 'DRAFT' NOT NULL,
	"signed_at" timestamp with time zone,
	"content_hash" char(64),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "psychology_records_encounter_id_unique" UNIQUE("encounter_id"),
	CONSTRAINT "chk_psychology_records_sign_consistency" CHECK (("psychology_records"."status" = 'DRAFT' AND "psychology_records"."signed_at" IS NULL AND "psychology_records"."content_hash" IS NULL) OR ("psychology_records"."status" = 'SIGNED' AND "psychology_records"."signed_at" IS NOT NULL AND "psychology_records"."content_hash" IS NOT NULL))
);
--> statement-breakpoint
CREATE TABLE "audit_logs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"actor_id" uuid,
	"actor_role" varchar(30),
	"action" varchar(60) NOT NULL,
	"resource_type" varchar(40) NOT NULL,
	"resource_id" uuid,
	"patient_id" uuid,
	"ip_address" "inet",
	"user_agent" text,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_granted_by_users_id_fk" FOREIGN KEY ("granted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "professional_schedules" ADD CONSTRAINT "professional_schedules_professional_id_professionals_id_fk" FOREIGN KEY ("professional_id") REFERENCES "public"."professionals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "professional_schedules" ADD CONSTRAINT "professional_schedules_specialty_id_specialties_id_fk" FOREIGN KEY ("specialty_id") REFERENCES "public"."specialties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "professional_schedules" ADD CONSTRAINT "professional_schedules_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "professional_specialties" ADD CONSTRAINT "professional_specialties_professional_id_professionals_id_fk" FOREIGN KEY ("professional_id") REFERENCES "public"."professionals"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "professional_specialties" ADD CONSTRAINT "professional_specialties_specialty_id_specialties_id_fk" FOREIGN KEY ("specialty_id") REFERENCES "public"."specialties"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "professionals" ADD CONSTRAINT "professionals_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "professionals" ADD CONSTRAINT "professionals_default_room_id_rooms_id_fk" FOREIGN KEY ("default_room_id") REFERENCES "public"."rooms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_allergies" ADD CONSTRAINT "patient_allergies_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_allergies" ADD CONSTRAINT "patient_allergies_recorded_by_professionals_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."professionals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_conditions" ADD CONSTRAINT "patient_conditions_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_conditions" ADD CONSTRAINT "patient_conditions_cid10_code_cid10_codes_code_fk" FOREIGN KEY ("cid10_code") REFERENCES "public"."cid10_codes"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_conditions" ADD CONSTRAINT "patient_conditions_ciap2_code_ciap2_codes_code_fk" FOREIGN KEY ("ciap2_code") REFERENCES "public"."ciap2_codes"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_conditions" ADD CONSTRAINT "patient_conditions_recorded_by_professionals_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."professionals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patients" ADD CONSTRAINT "patients_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_professional_id_professionals_id_fk" FOREIGN KEY ("professional_id") REFERENCES "public"."professionals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_specialty_id_specialties_id_fk" FOREIGN KEY ("specialty_id") REFERENCES "public"."specialties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "appointments_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "encounters" ADD CONSTRAINT "encounters_appointment_id_appointments_id_fk" FOREIGN KEY ("appointment_id") REFERENCES "public"."appointments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "encounters" ADD CONSTRAINT "encounters_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "encounters" ADD CONSTRAINT "encounters_professional_id_professionals_id_fk" FOREIGN KEY ("professional_id") REFERENCES "public"."professionals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "encounters" ADD CONSTRAINT "encounters_specialty_id_specialties_id_fk" FOREIGN KEY ("specialty_id") REFERENCES "public"."specialties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "encounters" ADD CONSTRAINT "encounters_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "encounters" ADD CONSTRAINT "encounters_checked_in_by_users_id_fk" FOREIGN KEY ("checked_in_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_encounter_id_encounters_id_fk" FOREIGN KEY ("encounter_id") REFERENCES "public"."encounters"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_clinical_record_id_clinical_records_id_fk" FOREIGN KEY ("clinical_record_id") REFERENCES "public"."clinical_records"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "attachments_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_documents" ADD CONSTRAINT "clinical_documents_encounter_id_encounters_id_fk" FOREIGN KEY ("encounter_id") REFERENCES "public"."encounters"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_documents" ADD CONSTRAINT "clinical_documents_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_documents" ADD CONSTRAINT "clinical_documents_professional_id_professionals_id_fk" FOREIGN KEY ("professional_id") REFERENCES "public"."professionals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_record_addendums" ADD CONSTRAINT "clinical_record_addendums_clinical_record_id_clinical_records_id_fk" FOREIGN KEY ("clinical_record_id") REFERENCES "public"."clinical_records"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_record_addendums" ADD CONSTRAINT "clinical_record_addendums_author_professional_id_professionals_id_fk" FOREIGN KEY ("author_professional_id") REFERENCES "public"."professionals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_records" ADD CONSTRAINT "clinical_records_encounter_id_encounters_id_fk" FOREIGN KEY ("encounter_id") REFERENCES "public"."encounters"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_records" ADD CONSTRAINT "clinical_records_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_records" ADD CONSTRAINT "clinical_records_professional_id_professionals_id_fk" FOREIGN KEY ("professional_id") REFERENCES "public"."professionals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_records" ADD CONSTRAINT "clinical_records_specialty_id_specialties_id_fk" FOREIGN KEY ("specialty_id") REFERENCES "public"."specialties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_records" ADD CONSTRAINT "clinical_records_primary_cid10_code_cid10_codes_code_fk" FOREIGN KEY ("primary_cid10_code") REFERENCES "public"."cid10_codes"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "psychology_record_addendums" ADD CONSTRAINT "psychology_record_addendums_psychology_record_id_psychology_records_id_fk" FOREIGN KEY ("psychology_record_id") REFERENCES "public"."psychology_records"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "psychology_record_addendums" ADD CONSTRAINT "psychology_record_addendums_psychologist_id_professionals_id_fk" FOREIGN KEY ("psychologist_id") REFERENCES "public"."professionals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "psychology_records" ADD CONSTRAINT "psychology_records_encounter_id_encounters_id_fk" FOREIGN KEY ("encounter_id") REFERENCES "public"."encounters"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "psychology_records" ADD CONSTRAINT "psychology_records_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "psychology_records" ADD CONSTRAINT "psychology_records_psychologist_id_professionals_id_fk" FOREIGN KEY ("psychologist_id") REFERENCES "public"."professionals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_id_users_id_fk" FOREIGN KEY ("actor_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_sessions_user_id" ON "sessions" USING btree ("user_id");--> statement-breakpoint
CREATE INDEX "idx_sessions_expires_at" ON "sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE UNIQUE INDEX "uq_user_roles_user_role" ON "user_roles" USING btree ("user_id","role");--> statement-breakpoint
CREATE INDEX "idx_prof_schedules_lookup" ON "professional_schedules" USING btree ("professional_id","day_of_week") WHERE "professional_schedules"."is_active" = TRUE;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_professionals_council" ON "professionals" USING btree ("council_type","council_number","council_uf");--> statement-breakpoint
CREATE INDEX "idx_patient_allergies_active" ON "patient_allergies" USING btree ("patient_id") WHERE "patient_allergies"."status" = 'ACTIVE';--> statement-breakpoint
CREATE INDEX "idx_patient_conditions_active" ON "patient_conditions" USING btree ("patient_id") WHERE "patient_conditions"."clinical_status" = 'ACTIVE';--> statement-breakpoint
CREATE UNIQUE INDEX "uq_patients_cpf" ON "patients" USING btree ("cpf") WHERE "patients"."cpf" IS NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "uq_patients_cns" ON "patients" USING btree ("cns") WHERE "patients"."cns" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_patients_birth_mother" ON "patients" USING btree ("birth_date","mother_name");--> statement-breakpoint
CREATE INDEX "idx_appointments_prof_range" ON "appointments" USING btree ("professional_id","scheduled_start","scheduled_end") WHERE "appointments"."status" NOT IN ('CANCELLED', 'NO_SHOW');--> statement-breakpoint
CREATE INDEX "idx_appointments_date_status" ON "appointments" USING btree ("scheduled_start","status");--> statement-breakpoint
CREATE INDEX "idx_encounters_active_queue" ON "encounters" USING btree ("professional_id","status","priority_level","checked_in_at") WHERE "encounters"."status" IN ('WAITING', 'CALLED', 'IN_PROGRESS');--> statement-breakpoint
CREATE INDEX "idx_encounters_patient_history" ON "encounters" USING btree ("patient_id","checked_in_at");--> statement-breakpoint
CREATE INDEX "idx_attachments_patient" ON "attachments" USING btree ("patient_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_attachments_encounter" ON "attachments" USING btree ("encounter_id");--> statement-breakpoint
CREATE INDEX "idx_clinical_documents_patient" ON "clinical_documents" USING btree ("patient_id","issued_at");--> statement-breakpoint
CREATE INDEX "idx_clinical_documents_encounter" ON "clinical_documents" USING btree ("encounter_id");--> statement-breakpoint
CREATE INDEX "idx_clinical_record_addendums_record" ON "clinical_record_addendums" USING btree ("clinical_record_id");--> statement-breakpoint
CREATE INDEX "idx_clinical_records_patient" ON "clinical_records" USING btree ("patient_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_clinical_records_payload_gin" ON "clinical_records" USING gin ("specialty_payload");--> statement-breakpoint
CREATE INDEX "idx_psychology_record_addendums_record" ON "psychology_record_addendums" USING btree ("psychology_record_id");--> statement-breakpoint
CREATE INDEX "idx_psychology_records_patient" ON "psychology_records" USING btree ("patient_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_psychology_records_psychologist" ON "psychology_records" USING btree ("psychologist_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_audit_patient_time" ON "audit_logs" USING btree ("patient_id","created_at") WHERE "audit_logs"."patient_id" IS NOT NULL;--> statement-breakpoint
CREATE INDEX "idx_audit_actor_time" ON "audit_logs" USING btree ("actor_id","created_at");--> statement-breakpoint
CREATE INDEX "idx_audit_resource" ON "audit_logs" USING btree ("resource_type","resource_id","created_at");