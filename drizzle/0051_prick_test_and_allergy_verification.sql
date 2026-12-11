-- Spec 04, D7 (ticket 11): allergy verification, the insect category and the prick wheal code.
-- Every existing allergy was recorded as a fact, so it becomes CONFIRMED through the default.
CREATE TYPE "public"."allergy_verification" AS ENUM('CONFIRMED', 'SUSPECTED');--> statement-breakpoint
ALTER TYPE "public"."allergy_category" ADD VALUE 'INSECT' BEFORE 'OTHER';--> statement-breakpoint
ALTER TABLE "patient_allergies" ADD COLUMN "verification" "allergy_verification" DEFAULT 'CONFIRMED' NOT NULL;--> statement-breakpoint
-- The wheal of each prick test allergen (the allergen is the observation's qualifier). The deploy
-- bootstrap upserts the same row from src/lib/clinical/observation-codes.ts.
INSERT INTO observation_codes (code, loinc, display_pt, category, value_type, ucum, decimals, min_plausible, max_plausible)
VALUES ('PRICK_WHEAL_MM', NULL, 'Prick test — pápula (mm)', 'ALLERGY_TEST', 'QUANTITY', 'mm', 1, 0, 100)
ON CONFLICT (code) DO NOTHING;
