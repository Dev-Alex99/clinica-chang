-- Ticket 21, A11: a dose takes one IMMEDIATE reaction and, after it, at most one LATE local or
-- systemic reaction. Existing rows become IMMEDIATE through the column default; the one-per-dose
-- unique constraint becomes one per (dose, onset), and a LATE reaction is never NONE.
-- Deploy: none. ADD COLUMN with a constant default does not rewrite the table (and fires no row
-- trigger); the new constraints take a brief ACCESS EXCLUSIVE lock on immunotherapy_dose_reactions.
CREATE TYPE "public"."immunotherapy_reaction_onset" AS ENUM('IMMEDIATE', 'LATE');--> statement-breakpoint
ALTER TABLE "immunotherapy_dose_reactions" DROP CONSTRAINT "uq_immunotherapy_dose_reactions_dose";--> statement-breakpoint
ALTER TABLE "immunotherapy_dose_reactions" ADD COLUMN "onset" "immunotherapy_reaction_onset" DEFAULT 'IMMEDIATE' NOT NULL;--> statement-breakpoint
ALTER TABLE "immunotherapy_dose_reactions" ADD CONSTRAINT "uq_immunotherapy_dose_reactions_dose_onset" UNIQUE("clinic_id","dose_id","onset");--> statement-breakpoint
ALTER TABLE "immunotherapy_dose_reactions" ADD CONSTRAINT "chk_immunotherapy_dose_reactions_late_grade" CHECK ("immunotherapy_dose_reactions"."onset" = 'IMMEDIATE' OR "immunotherapy_dose_reactions"."grade" <> 'NONE');