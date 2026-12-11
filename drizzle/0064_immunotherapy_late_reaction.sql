CREATE TYPE "public"."immunotherapy_reaction_onset" AS ENUM('IMMEDIATE', 'LATE');--> statement-breakpoint
ALTER TABLE "immunotherapy_dose_reactions" DROP CONSTRAINT "uq_immunotherapy_dose_reactions_dose";--> statement-breakpoint
ALTER TABLE "immunotherapy_dose_reactions" ADD COLUMN "onset" "immunotherapy_reaction_onset" DEFAULT 'IMMEDIATE' NOT NULL;--> statement-breakpoint
ALTER TABLE "immunotherapy_dose_reactions" ADD CONSTRAINT "uq_immunotherapy_dose_reactions_dose_onset" UNIQUE("clinic_id","dose_id","onset");--> statement-breakpoint
ALTER TABLE "immunotherapy_dose_reactions" ADD CONSTRAINT "chk_immunotherapy_dose_reactions_late_grade" CHECK ("immunotherapy_dose_reactions"."onset" = 'IMMEDIATE' OR "immunotherapy_dose_reactions"."grade" <> 'NONE');