-- spec 07/03: the first-run tour ("Conhecer o CuraDesk"). One row per account and clinic records
-- whether the account completed or skipped the tour and which version it saw, so the offer does not
-- come back on another device and comes back when the tour's version grows.
-- Deploy: none. New empty table.
CREATE TYPE "public"."product_tour_outcome" AS ENUM('COMPLETED', 'DISMISSED');--> statement-breakpoint
CREATE TABLE "product_tour_progress" (
	"id" uuid PRIMARY KEY NOT NULL,
	"clinic_id" uuid DEFAULT app_current_clinic_id() NOT NULL,
	"user_id" uuid NOT NULL,
	"outcome" "product_tour_outcome" NOT NULL,
	"tour_version" smallint NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "uq_product_tour_progress_clinic_user" UNIQUE("clinic_id","user_id")
);
--> statement-breakpoint
ALTER TABLE "product_tour_progress" ADD CONSTRAINT "product_tour_progress_clinic_id_clinics_id_fk" FOREIGN KEY ("clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_tour_progress" ADD CONSTRAINT "product_tour_progress_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint

-- Custom SQL: a clinic table like any other, with the canonical policies.
CALL enable_tenant_isolation('product_tour_progress');
--> statement-breakpoint

-- Least privilege (0033): listed in src/test/app-role-privileges.ts.
GRANT SELECT, INSERT, UPDATE ON product_tour_progress TO clinica_chang_app;
