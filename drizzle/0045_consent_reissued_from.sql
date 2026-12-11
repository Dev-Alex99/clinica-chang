ALTER TABLE "consent_terms" ADD COLUMN "reissued_from_id" uuid;--> statement-breakpoint
ALTER TABLE "consent_terms" ADD CONSTRAINT "uq_consent_terms_clinic_id_id" UNIQUE("clinic_id","id");--> statement-breakpoint
ALTER TABLE "consent_terms" ADD CONSTRAINT "fk_consent_terms_reissued_from_id" FOREIGN KEY ("clinic_id","reissued_from_id") REFERENCES "public"."consent_terms"("clinic_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "idx_consent_terms_reissued_from" ON "consent_terms" USING btree ("reissued_from_id");--> statement-breakpoint

-- Custom SQL (spec 03, ticket 10): link the reissues made before this column existed, which only
-- the CONSENT_TERM_REISSUED audit row recorded. A signed term is immutable (0008), so only the
-- successors not yet signed are linked; every unsigned term expires within 24 hours anyway.
UPDATE "consent_terms" AS successor
SET "reissued_from_id" = (audit."metadata" ->> 'previousConsentId')::uuid
FROM "audit_logs" AS audit
WHERE audit."action" = 'CONSENT_TERM_REISSUED'
  AND audit."resource_id" = successor."id"
  AND audit."clinic_id" = successor."clinic_id"
  AND successor."status" <> 'SIGNED'
  AND successor."reissued_from_id" IS NULL
  AND EXISTS (
    SELECT 1 FROM "consent_terms" AS previous
    WHERE previous."clinic_id" = successor."clinic_id"
      AND previous."id" = (audit."metadata" ->> 'previousConsentId')::uuid
  );
