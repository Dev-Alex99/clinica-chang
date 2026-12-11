ALTER TABLE "patient_medications" ADD COLUMN "source_document_id" uuid;--> statement-breakpoint
ALTER TABLE "patient_medications" ADD COLUMN "last_prescribed_document_id" uuid;--> statement-breakpoint
ALTER TABLE "patient_medications" ADD COLUMN "last_prescribed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "patient_medications" ADD CONSTRAINT "fk_patient_medications_source_document_id" FOREIGN KEY ("clinic_id","source_document_id") REFERENCES "public"."clinical_documents"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "patient_medications" ADD CONSTRAINT "fk_patient_medications_last_prescribed_document_id" FOREIGN KEY ("clinic_id","last_prescribed_document_id") REFERENCES "public"."clinical_documents"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_patient_medications_source_document" ON "patient_medications" USING btree ("source_document_id");