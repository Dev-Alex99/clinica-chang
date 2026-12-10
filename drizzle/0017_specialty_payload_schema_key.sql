-- A5: the clinical form comes from payload_schema_key, never from the specialty name. Specialties
-- created in /admin before this migration have no key: medical ones open Clínica Geral and
-- psychology ones the isolated psychology record. Unknown keys are reset the same way.
UPDATE "specialties" SET "payload_schema_key" = 'general_medicine_v1', "updated_at" = now()
WHERE "record_domain" = 'MEDICAL'
	AND ("payload_schema_key" IS NULL
		OR "payload_schema_key" NOT IN ('general_medicine_v1', 'allergy_immunology_v1', 'ultrasound_v1'));--> statement-breakpoint
UPDATE "specialties" SET "payload_schema_key" = 'psychology_v1', "updated_at" = now()
WHERE "record_domain" = 'PSYCHOLOGY'
	AND ("payload_schema_key" IS NULL OR "payload_schema_key" <> 'psychology_v1');--> statement-breakpoint
ALTER TABLE "specialties" ALTER COLUMN "payload_schema_key" SET DEFAULT 'general_medicine_v1';--> statement-breakpoint
ALTER TABLE "specialties" ALTER COLUMN "payload_schema_key" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "specialties" ADD CONSTRAINT "chk_specialties_payload_schema_key" CHECK (("specialties"."record_domain" = 'MEDICAL' AND "specialties"."payload_schema_key" IN ('general_medicine_v1', 'allergy_immunology_v1', 'ultrasound_v1')) OR ("specialties"."record_domain" = 'PSYCHOLOGY' AND "specialties"."payload_schema_key" = 'psychology_v1'));
