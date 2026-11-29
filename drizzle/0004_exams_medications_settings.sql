CREATE TYPE "public"."exam_order_status" AS ENUM('PENDING', 'RESULT_RECEIVED', 'REVIEWED', 'CANCELLED');--> statement-breakpoint
CREATE TYPE "public"."exam_result_classification" AS ENUM('NORMAL', 'ABNORMAL', 'INCONCLUSIVE');--> statement-breakpoint
CREATE TABLE "clinic_settings" (
	"id" varchar(32) PRIMARY KEY DEFAULT 'default' NOT NULL,
	"clinic_name" varchar(160) NOT NULL,
	"address" text NOT NULL,
	"city" varchar(120) NOT NULL,
	"phone" varchar(40),
	"email" varchar(160),
	"cnpj" varchar(32),
	"cnes" varchar(32),
	"updated_by_user_id" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "exam_orders" (
	"id" uuid PRIMARY KEY NOT NULL,
	"patient_id" uuid NOT NULL,
	"encounter_id" uuid,
	"source_document_id" uuid,
	"requested_by_professional_id" uuid NOT NULL,
	"exam_name" varchar(200) NOT NULL,
	"exam_category" varchar(80),
	"clinical_indication" text,
	"status" "exam_order_status" DEFAULT 'PENDING' NOT NULL,
	"result_summary" text,
	"result_classification" "exam_result_classification",
	"result_date" date,
	"result_attachment_id" uuid,
	"recorded_by_user_id" uuid,
	"reviewed_by_professional_id" uuid,
	"reviewed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "patient_medications" (
	"id" uuid PRIMARY KEY NOT NULL,
	"patient_id" uuid NOT NULL,
	"medication_name" varchar(200) NOT NULL,
	"dosage" varchar(120),
	"frequency" varchar(120),
	"route" varchar(80),
	"is_continuous" boolean DEFAULT true NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"started_at" date,
	"stopped_at" date,
	"notes" text,
	"recorded_by_professional_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "clinic_settings" ADD CONSTRAINT "clinic_settings_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exam_orders" ADD CONSTRAINT "exam_orders_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exam_orders" ADD CONSTRAINT "exam_orders_encounter_id_encounters_id_fk" FOREIGN KEY ("encounter_id") REFERENCES "public"."encounters"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exam_orders" ADD CONSTRAINT "exam_orders_source_document_id_clinical_documents_id_fk" FOREIGN KEY ("source_document_id") REFERENCES "public"."clinical_documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exam_orders" ADD CONSTRAINT "exam_orders_requested_by_professional_id_professionals_id_fk" FOREIGN KEY ("requested_by_professional_id") REFERENCES "public"."professionals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exam_orders" ADD CONSTRAINT "exam_orders_result_attachment_id_attachments_id_fk" FOREIGN KEY ("result_attachment_id") REFERENCES "public"."attachments"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exam_orders" ADD CONSTRAINT "exam_orders_recorded_by_user_id_users_id_fk" FOREIGN KEY ("recorded_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exam_orders" ADD CONSTRAINT "exam_orders_reviewed_by_professional_id_professionals_id_fk" FOREIGN KEY ("reviewed_by_professional_id") REFERENCES "public"."professionals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_medications" ADD CONSTRAINT "patient_medications_patient_id_patients_id_fk" FOREIGN KEY ("patient_id") REFERENCES "public"."patients"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_medications" ADD CONSTRAINT "patient_medications_recorded_by_professional_id_professionals_id_fk" FOREIGN KEY ("recorded_by_professional_id") REFERENCES "public"."professionals"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_exam_orders_patient_status_created" ON "exam_orders" USING btree ("patient_id","status","created_at");--> statement-breakpoint
CREATE INDEX "idx_exam_orders_encounter" ON "exam_orders" USING btree ("encounter_id");--> statement-breakpoint
CREATE INDEX "idx_patient_medications_patient_active" ON "patient_medications" USING btree ("patient_id","is_active");