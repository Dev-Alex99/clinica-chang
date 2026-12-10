CREATE TYPE "public"."document_file_kind" AS ENUM('ISSUED_PDF', 'LEGACY_REGENERATED_PDF');--> statement-breakpoint
CREATE TABLE "clinical_document_files" (
	"id" uuid PRIMARY KEY NOT NULL,
	"document_id" uuid NOT NULL,
	"kind" "document_file_kind" NOT NULL,
	"storage_bucket" varchar(100) NOT NULL,
	"storage_key" text NOT NULL,
	"sha256" char(64) NOT NULL,
	"byte_size" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "clinical_document_files_storage_key_unique" UNIQUE("storage_key"),
	CONSTRAINT "uq_clinical_document_files_document_kind" UNIQUE("document_id","kind"),
	CONSTRAINT "chk_clinical_document_files_size_positive" CHECK ("clinical_document_files"."byte_size" > 0)
);
--> statement-breakpoint
ALTER TABLE "clinical_document_files" ADD CONSTRAINT "clinical_document_files_document_id_clinical_documents_id_fk" FOREIGN KEY ("document_id") REFERENCES "public"."clinical_documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "clinical_documents" DROP COLUMN "pdf_storage_key";--> statement-breakpoint

-- Custom SQL: the files of an issued document are write-once (spec 01, A3).
DROP TRIGGER IF EXISTS trg_clinical_document_files_append_only ON clinical_document_files;
--> statement-breakpoint

CREATE TRIGGER trg_clinical_document_files_append_only
  BEFORE UPDATE OR DELETE ON clinical_document_files
  FOR EACH ROW
  EXECUTE FUNCTION prevent_append_only_mutation();
--> statement-breakpoint

DROP TRIGGER IF EXISTS trg_clinical_document_files_no_truncate ON clinical_document_files;
--> statement-breakpoint

CREATE TRIGGER trg_clinical_document_files_no_truncate
  BEFORE TRUNCATE ON clinical_document_files
  FOR EACH STATEMENT
  EXECUTE FUNCTION prevent_append_only_mutation();
--> statement-breakpoint

-- 0009 grants UPDATE/DELETE on every new table by default; this one is append-only.
REVOKE UPDATE, DELETE ON clinical_document_files FROM clinica_chang_app;
