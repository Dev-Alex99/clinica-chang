-- Spec 04, ticket 19 (D1, D8): the images of a report, ordered, captioned and chosen for its PDF.
CREATE TABLE "clinical_record_images" (
	"id" uuid PRIMARY KEY NOT NULL,
	"clinic_id" uuid DEFAULT app_current_clinic_id() NOT NULL,
	"clinical_record_id" uuid NOT NULL,
	"patient_id" uuid NOT NULL,
	"attachment_id" uuid NOT NULL,
	"position" smallint NOT NULL,
	"caption" varchar(300),
	"include_in_report" boolean DEFAULT false NOT NULL,
	"added_by_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_clinical_record_images_clinic_id_id" UNIQUE("clinic_id","id"),
	CONSTRAINT "uq_clinical_record_images_attachment" UNIQUE("clinic_id","attachment_id"),
	CONSTRAINT "uq_clinical_record_images_position" UNIQUE("clinic_id","clinical_record_id","position"),
	CONSTRAINT "chk_clinical_record_images_position" CHECK ("clinical_record_images"."position" >= 1),
	CONSTRAINT "chk_clinical_record_images_caption" CHECK ("clinical_record_images"."caption" IS NULL OR char_length(btrim("clinical_record_images"."caption")) > 0)
);
--> statement-breakpoint
ALTER TABLE "clinical_record_images" ADD CONSTRAINT "clinical_record_images_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_record_images" ADD CONSTRAINT "clinical_record_images_added_by_user_id_users_id_fk" FOREIGN KEY ("added_by_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_record_images" ADD CONSTRAINT "fk_clinical_record_images_clinical_record_id" FOREIGN KEY ("clinic_id","clinical_record_id") REFERENCES "public"."clinical_records"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_record_images" ADD CONSTRAINT "fk_clinical_record_images_patient_id" FOREIGN KEY ("clinic_id","patient_id") REFERENCES "public"."patients"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_record_images" ADD CONSTRAINT "fk_clinical_record_images_attachment_id" FOREIGN KEY ("clinic_id","attachment_id") REFERENCES "public"."attachments"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint

-- Custom SQL: a clinic table like any other, with the canonical policies.
CALL enable_tenant_isolation('clinical_record_images');
--> statement-breakpoint

-- The signature of the record freezes its images, for the schema owner too (CODING_STANDARDS
-- §3.2): no image is added, reordered, recaptioned, chosen or removed once the record is SIGNED,
-- and an image never moves to another record, patient or file.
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
  target_record_id := NEW.clinical_record_id;
  SELECT status::text INTO record_status FROM clinical_records WHERE id = target_record_id;
  IF record_status = 'SIGNED' THEN
    RAISE EXCEPTION 'Clinical record (id=%) is SIGNED: its images in table "%" are frozen (%)',
      target_record_id, TG_TABLE_NAME, TG_OP
      USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER trg_clinical_record_images_signed
  BEFORE INSERT OR UPDATE OR DELETE ON clinical_record_images
  FOR EACH ROW
  EXECUTE FUNCTION prevent_signed_record_image_mutation();
--> statement-breakpoint
CREATE TRIGGER trg_clinical_record_images_no_truncate
  BEFORE TRUNCATE ON clinical_record_images
  FOR EACH STATEMENT
  EXECUTE FUNCTION prevent_append_only_mutation();
--> statement-breakpoint

-- Least privilege (0033): listed in src/test/app-role-privileges.ts. Never deleted.
GRANT SELECT, INSERT, UPDATE ON clinical_record_images TO clinica_chang_app;
