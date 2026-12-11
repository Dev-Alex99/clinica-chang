-- env/03, item 1: the forms a specialty may open move from the enumerating CHECK
-- chk_specialties_payload_schema_key to the global lookup table payload_schemas and a composite FK
-- (payload_schema_key, record_domain). psychology_v1 is the only PSYCHOLOGY key, so a MEDICAL specialty
-- still cannot point at it. The bootstrap syncs the keys from src/lib/clinical/specialty-form-key.ts
-- (src/db/seed-payload-schemas.ts); this migration loads only the keys that exist today.
-- Deploy: none beyond the bootstrap. Validating the FK scans specialties (a few rows); a form key
-- added later reaches the table through the bootstrap, so run it before the application opens.
CREATE TABLE "payload_schemas" (
	"key" varchar(60) PRIMARY KEY NOT NULL,
	"record_domain" "record_domain" NOT NULL,
	CONSTRAINT "uq_payload_schemas_key_record_domain" UNIQUE("key","record_domain")
);
--> statement-breakpoint
-- Least privilege (0033): a global catalogue, read-only for the app role (src/test/app-role-privileges.ts).
GRANT SELECT ON payload_schemas TO clinica_chang_app;--> statement-breakpoint
INSERT INTO "payload_schemas" ("key", "record_domain") VALUES
	('general_medicine_v1', 'MEDICAL'),
	('allergy_immunology_v1', 'MEDICAL'),
	('ultrasound_v1', 'MEDICAL'),
	('gynecology_obstetrics_v1', 'MEDICAL'),
	('pediatrics_v1', 'MEDICAL'),
	('psychology_v1', 'PSYCHOLOGY')
ON CONFLICT DO NOTHING;--> statement-breakpoint
ALTER TABLE "specialties" DROP CONSTRAINT "chk_specialties_payload_schema_key";--> statement-breakpoint
ALTER TABLE "specialties" ADD CONSTRAINT "fk_specialties_payload_schema" FOREIGN KEY ("payload_schema_key","record_domain") REFERENCES "public"."payload_schemas"("key","record_domain") ON DELETE no action ON UPDATE no action;
