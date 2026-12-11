-- Spec 04 review N1: a row has at most one correction or retraction. Today every writer derives
-- supersedes_id under the exam-order, triage or record lock; the index makes it a database rule
-- (src/lib/http/unique-constraint-conflicts.ts answers it with a 409). The unique index replaces
-- the plain one and serves the same "not superseded" probes. Built before the old one is dropped.
CREATE UNIQUE INDEX "uq_observations_supersedes" ON "observations" USING btree ("clinic_id","supersedes_id") WHERE "observations"."supersedes_id" IS NOT NULL;--> statement-breakpoint
DROP INDEX "idx_observations_supersedes";
