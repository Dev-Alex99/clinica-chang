ALTER TABLE "professionals" DROP CONSTRAINT "professionals_user_id_unique";--> statement-breakpoint
DROP INDEX "uq_user_roles_user_role";--> statement-breakpoint
DROP INDEX "uq_professionals_council";--> statement-breakpoint
ALTER TABLE "sessions" ADD COLUMN "active_clinic_id" uuid;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_active_clinic_id_clinics_id_fk" FOREIGN KEY ("active_clinic_id") REFERENCES "public"."clinics"("id") ON DELETE no action ON UPDATE no action;