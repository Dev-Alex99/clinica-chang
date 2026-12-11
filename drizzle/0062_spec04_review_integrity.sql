-- Spec 04 review N2, N3 and N4. Every table here is small at deploy time (spec 04 has not been
-- deployed); the pending migrations apply in one transaction under stop-then-start (0049).
--
-- N2: a child row names its patient, and so does its parent: the composite foreign keys now carry
-- `patient_id`, so a child of another patient than its parent's is refused (23503). The parents get
-- a unique key over (clinic_id, id, patient_id) for them to reference. Adding them scans each table
-- once; the deploy checklist lists the query that must return no row first.
ALTER TABLE "attachments" ADD CONSTRAINT "uq_attachments_clinic_id_id_patient" UNIQUE("clinic_id","id","patient_id");--> statement-breakpoint
ALTER TABLE "clinical_records" ADD CONSTRAINT "uq_clinical_records_clinic_id_id_patient" UNIQUE("clinic_id","id","patient_id");--> statement-breakpoint
ALTER TABLE "exam_orders" ADD CONSTRAINT "uq_exam_orders_clinic_id_id_patient" UNIQUE("clinic_id","id","patient_id");--> statement-breakpoint
ALTER TABLE "immunotherapy_courses" ADD CONSTRAINT "uq_immunotherapy_courses_clinic_id_id_patient" UNIQUE("clinic_id","id","patient_id");--> statement-breakpoint
ALTER TABLE "immunotherapy_doses" ADD CONSTRAINT "uq_immunotherapy_doses_clinic_id_id_patient" UNIQUE("clinic_id","id","patient_id");--> statement-breakpoint
ALTER TABLE "observations" DROP CONSTRAINT "fk_observations_exam_order_id";--> statement-breakpoint
ALTER TABLE "observations" ADD CONSTRAINT "fk_observations_exam_order_id" FOREIGN KEY ("clinic_id","exam_order_id","patient_id") REFERENCES "public"."exam_orders"("clinic_id","id","patient_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "immunotherapy_doses" DROP CONSTRAINT "fk_immunotherapy_doses_course_id";--> statement-breakpoint
ALTER TABLE "immunotherapy_doses" ADD CONSTRAINT "fk_immunotherapy_doses_course_id" FOREIGN KEY ("clinic_id","course_id","patient_id") REFERENCES "public"."immunotherapy_courses"("clinic_id","id","patient_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "immunotherapy_dose_reactions" DROP CONSTRAINT "fk_immunotherapy_dose_reactions_dose_id";--> statement-breakpoint
ALTER TABLE "immunotherapy_dose_reactions" ADD CONSTRAINT "fk_immunotherapy_dose_reactions_dose_id" FOREIGN KEY ("clinic_id","dose_id","patient_id") REFERENCES "public"."immunotherapy_doses"("clinic_id","id","patient_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_record_images" DROP CONSTRAINT "fk_clinical_record_images_clinical_record_id";--> statement-breakpoint
ALTER TABLE "clinical_record_images" ADD CONSTRAINT "fk_clinical_record_images_clinical_record_id" FOREIGN KEY ("clinic_id","clinical_record_id","patient_id") REFERENCES "public"."clinical_records"("clinic_id","id","patient_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_record_images" DROP CONSTRAINT "fk_clinical_record_images_attachment_id";--> statement-breakpoint
ALTER TABLE "clinical_record_images" ADD CONSTRAINT "fk_clinical_record_images_attachment_id" FOREIGN KEY ("clinic_id","attachment_id","patient_id") REFERENCES "public"."attachments"("clinic_id","id","patient_id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint

-- N2: the app role updates only the columns the doctor changes on a course, never its patient,
-- clinic or author (the doses' foreign key above refuses a patient change too).
REVOKE UPDATE ON "immunotherapy_courses" FROM clinica_chang_app;--> statement-breakpoint
GRANT UPDATE ("lot_number", "concentration", "phase", "schedule_description", "interval_days", "status", "updated_at") ON "immunotherapy_courses" TO clinica_chang_app;--> statement-breakpoint

-- N4: an image removed from a draft keeps its row, marked, and gives up its place in the order.
ALTER TABLE "clinical_record_images" ADD COLUMN "removed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "clinical_record_images" ADD COLUMN "removed_by_user_id" uuid;--> statement-breakpoint
ALTER TABLE "clinical_record_images" ADD CONSTRAINT "clinical_record_images_removed_by_user_id_users_id_fk" FOREIGN KEY ("removed_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_record_images" ADD CONSTRAINT "chk_clinical_record_images_removed" CHECK (("clinical_record_images"."removed_at" IS NULL) = ("clinical_record_images"."removed_by_user_id" IS NULL));--> statement-breakpoint
ALTER TABLE "clinical_record_images" DROP CONSTRAINT "uq_clinical_record_images_position";--> statement-breakpoint
CREATE UNIQUE INDEX "uq_clinical_record_images_position" ON "clinical_record_images" USING btree ("clinic_id","clinical_record_id","position") WHERE "clinical_record_images"."removed_at" IS NULL;--> statement-breakpoint

-- N3 and N4: the record's status is read FOR SHARE, so a writer that skipped the record lock still
-- waits for a signature in flight and then sees SIGNED. A removed image stays removed.
CREATE OR REPLACE FUNCTION prevent_signed_record_image_mutation()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  target_record_id uuid;
  record_status text;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Images in table "%" (id=%) are never deleted', TG_TABLE_NAME, OLD.id
      USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' AND (
    NEW.clinical_record_id IS DISTINCT FROM OLD.clinical_record_id
    OR NEW.patient_id IS DISTINCT FROM OLD.patient_id
    OR NEW.attachment_id IS DISTINCT FROM OLD.attachment_id
    OR NEW.clinic_id IS DISTINCT FROM OLD.clinic_id
  ) THEN
    RAISE EXCEPTION 'Image in table "%" (id=%) cannot change its record, patient or file', TG_TABLE_NAME, OLD.id
      USING ERRCODE = '42501';
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.removed_at IS NOT NULL AND (
    NEW.removed_at IS DISTINCT FROM OLD.removed_at
    OR NEW.removed_by_user_id IS DISTINCT FROM OLD.removed_by_user_id
  ) THEN
    RAISE EXCEPTION 'Image in table "%" (id=%) was removed from its report and stays removed', TG_TABLE_NAME, OLD.id
      USING ERRCODE = '42501';
  END IF;
  target_record_id := NEW.clinical_record_id;
  SELECT status::text INTO record_status FROM clinical_records WHERE id = target_record_id FOR SHARE;
  IF record_status = 'SIGNED' THEN
    RAISE EXCEPTION 'Clinical record (id=%) is SIGNED: its images in table "%" are frozen (%)',
      target_record_id, TG_TABLE_NAME, TG_OP
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
