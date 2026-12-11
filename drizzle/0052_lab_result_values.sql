-- Spec 04, ticket 08 (D4, OD10): lab results per analyte. Global panels of analytes, the external
-- result flag of an exam order, and observations of an exam order that has no encounter. No table is
-- rewritten: new tables, a column with a constant default and DROP NOT NULL are metadata; the CHECK
-- scans `observations` once under its lock, and every existing row meets it (they all have an encounter).
CREATE TABLE "observation_panel_members" (
	"panel_code" varchar(40) NOT NULL,
	"observation_code" varchar(40) NOT NULL,
	"position" smallint NOT NULL,
	CONSTRAINT "observation_panel_members_pkey" PRIMARY KEY("panel_code","observation_code")
);
--> statement-breakpoint
CREATE TABLE "observation_panels" (
	"code" varchar(40) PRIMARY KEY NOT NULL,
	"display_pt" varchar(200) NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL
);
--> statement-breakpoint
-- Least privilege (0033): listed in src/test/app-role-privileges.ts, like observation_codes. The deploy
-- bootstrap upserts the rows from src/lib/clinical/lab-observation-codes.ts.
GRANT SELECT ON observation_panels, observation_panel_members TO clinica_chang_app;
--> statement-breakpoint
-- An external result's exam order has no encounter; its values keep the order as their origin.
ALTER TABLE "observations" ALTER COLUMN "encounter_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "exam_orders" ADD COLUMN "external_request" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "observation_panel_members" ADD CONSTRAINT "observation_panel_members_panel_code_observation_panels_code_fk" FOREIGN KEY ("panel_code") REFERENCES "public"."observation_panels"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "observation_panel_members" ADD CONSTRAINT "observation_panel_members_observation_code_observation_codes_code_fk" FOREIGN KEY ("observation_code") REFERENCES "public"."observation_codes"("code") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "observations" ADD CONSTRAINT "chk_observations_encounter" CHECK ("observations"."encounter_id" IS NOT NULL OR "observations"."exam_order_id" IS NOT NULL);
