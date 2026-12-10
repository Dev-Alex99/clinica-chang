CREATE TYPE "public"."consent_signer_role" AS ENUM('PATIENT', 'LEGAL_GUARDIAN');--> statement-breakpoint
ALTER TABLE "consent_terms" ADD COLUMN "signer_role" "consent_signer_role";--> statement-breakpoint
ALTER TABLE "consent_terms" ADD COLUMN "signer_identity_verified" boolean;--> statement-breakpoint
ALTER TABLE "consent_terms" ADD COLUMN "failed_sign_attempts" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "consent_terms" ADD CONSTRAINT "chk_consent_terms_failed_sign_attempts" CHECK ("consent_terms"."failed_sign_attempts" >= 0);