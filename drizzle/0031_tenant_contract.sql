-- Contract step of multi-tenancy (spec 02, ticket 09, D5 and D14): the schema half. The policy
-- half is the next migration. Only catalog changes here: no row is UPDATEd, so the immutability
-- triggers of signed records, issued documents and audit_logs never fire.

-- clinic_settings was copied into clinics by 0019 and its later edits by 0030; nothing reads it.
DROP TABLE "clinic_settings";
--> statement-breakpoint
-- Date-only indexes, superseded by the clinic-led ones now that every query is clinic-filtered by
-- the strict policy (idx_appointments_clinic_date_status, idx_encounters_clinic_checked_in_at).
DROP INDEX "idx_appointments_date_status";
--> statement-breakpoint
DROP INDEX "idx_encounters_checked_in_at";
--> statement-breakpoint
-- Composite foreign keys need UNIQUE (clinic_id, id) on every parent.
ALTER TABLE "professionals" ADD CONSTRAINT "uq_professionals_clinic_id_id" UNIQUE("clinic_id","id");
--> statement-breakpoint
ALTER TABLE "rooms" ADD CONSTRAINT "uq_rooms_clinic_id_id" UNIQUE("clinic_id","id");
--> statement-breakpoint
ALTER TABLE "specialties" ADD CONSTRAINT "uq_specialties_clinic_id_id" UNIQUE("clinic_id","id");
--> statement-breakpoint
ALTER TABLE "patients" ADD CONSTRAINT "uq_patients_clinic_id_id" UNIQUE("clinic_id","id");
--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "uq_appointments_clinic_id_id" UNIQUE("clinic_id","id");
--> statement-breakpoint
ALTER TABLE "encounters" ADD CONSTRAINT "uq_encounters_clinic_id_id" UNIQUE("clinic_id","id");
--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "uq_attachments_clinic_id_id" UNIQUE("clinic_id","id");
--> statement-breakpoint
ALTER TABLE "clinical_documents" ADD CONSTRAINT "uq_clinical_documents_clinic_id_id" UNIQUE("clinic_id","id");
--> statement-breakpoint
ALTER TABLE "clinical_records" ADD CONSTRAINT "uq_clinical_records_clinic_id_id" UNIQUE("clinic_id","id");
--> statement-breakpoint
ALTER TABLE "psychology_records" ADD CONSTRAINT "uq_psychology_records_clinic_id_id" UNIQUE("clinic_id","id");
--> statement-breakpoint
ALTER TABLE "patient_onboarding_links" ADD CONSTRAINT "uq_patient_onboarding_links_clinic_id_id" UNIQUE("clinic_id","id");
--> statement-breakpoint
-- Every reference between clinic tables becomes (clinic_id, x_id) -> parent(clinic_id, id), so a
-- row can never point at another clinic's row, even for the schema owner, who bypasses RLS.
-- Each key is added NOT VALID and validated below, after the simple key it replaces is gone. The
-- migrator runs every pending migration in one transaction, so locks still last until COMMIT; the
-- scans are small (one clinic) and run before the new server starts.
ALTER TABLE "professional_schedules" ADD CONSTRAINT "fk_professional_schedules_professional_id" FOREIGN KEY ("clinic_id","professional_id") REFERENCES "public"."professionals"("clinic_id","id") ON DELETE cascade ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "professional_schedules" ADD CONSTRAINT "fk_professional_schedules_specialty_id" FOREIGN KEY ("clinic_id","specialty_id") REFERENCES "public"."specialties"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "professional_schedules" ADD CONSTRAINT "fk_professional_schedules_room_id" FOREIGN KEY ("clinic_id","room_id") REFERENCES "public"."rooms"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "professional_specialties" ADD CONSTRAINT "fk_professional_specialties_professional_id" FOREIGN KEY ("clinic_id","professional_id") REFERENCES "public"."professionals"("clinic_id","id") ON DELETE cascade ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "professional_specialties" ADD CONSTRAINT "fk_professional_specialties_specialty_id" FOREIGN KEY ("clinic_id","specialty_id") REFERENCES "public"."specialties"("clinic_id","id") ON DELETE cascade ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "professionals" ADD CONSTRAINT "fk_professionals_default_room_id" FOREIGN KEY ("clinic_id","default_room_id") REFERENCES "public"."rooms"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "patient_allergies" ADD CONSTRAINT "fk_patient_allergies_patient_id" FOREIGN KEY ("clinic_id","patient_id") REFERENCES "public"."patients"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "patient_allergies" ADD CONSTRAINT "fk_patient_allergies_recorded_by" FOREIGN KEY ("clinic_id","recorded_by") REFERENCES "public"."professionals"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "patient_conditions" ADD CONSTRAINT "fk_patient_conditions_patient_id" FOREIGN KEY ("clinic_id","patient_id") REFERENCES "public"."patients"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "patient_conditions" ADD CONSTRAINT "fk_patient_conditions_recorded_by" FOREIGN KEY ("clinic_id","recorded_by") REFERENCES "public"."professionals"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "fk_appointments_patient_id" FOREIGN KEY ("clinic_id","patient_id") REFERENCES "public"."patients"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "fk_appointments_professional_id" FOREIGN KEY ("clinic_id","professional_id") REFERENCES "public"."professionals"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "fk_appointments_specialty_id" FOREIGN KEY ("clinic_id","specialty_id") REFERENCES "public"."specialties"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "appointments" ADD CONSTRAINT "fk_appointments_room_id" FOREIGN KEY ("clinic_id","room_id") REFERENCES "public"."rooms"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "encounters" ADD CONSTRAINT "fk_encounters_appointment_id" FOREIGN KEY ("clinic_id","appointment_id") REFERENCES "public"."appointments"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "encounters" ADD CONSTRAINT "fk_encounters_patient_id" FOREIGN KEY ("clinic_id","patient_id") REFERENCES "public"."patients"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "encounters" ADD CONSTRAINT "fk_encounters_professional_id" FOREIGN KEY ("clinic_id","professional_id") REFERENCES "public"."professionals"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "encounters" ADD CONSTRAINT "fk_encounters_specialty_id" FOREIGN KEY ("clinic_id","specialty_id") REFERENCES "public"."specialties"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "encounters" ADD CONSTRAINT "fk_encounters_room_id" FOREIGN KEY ("clinic_id","room_id") REFERENCES "public"."rooms"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "fk_attachments_patient_id" FOREIGN KEY ("clinic_id","patient_id") REFERENCES "public"."patients"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "fk_attachments_encounter_id" FOREIGN KEY ("clinic_id","encounter_id") REFERENCES "public"."encounters"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "attachments" ADD CONSTRAINT "fk_attachments_clinical_record_id" FOREIGN KEY ("clinic_id","clinical_record_id") REFERENCES "public"."clinical_records"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "clinical_document_files" ADD CONSTRAINT "fk_clinical_document_files_document_id" FOREIGN KEY ("clinic_id","document_id") REFERENCES "public"."clinical_documents"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "clinical_documents" ADD CONSTRAINT "fk_clinical_documents_encounter_id" FOREIGN KEY ("clinic_id","encounter_id") REFERENCES "public"."encounters"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "clinical_documents" ADD CONSTRAINT "fk_clinical_documents_patient_id" FOREIGN KEY ("clinic_id","patient_id") REFERENCES "public"."patients"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "clinical_documents" ADD CONSTRAINT "fk_clinical_documents_professional_id" FOREIGN KEY ("clinic_id","professional_id") REFERENCES "public"."professionals"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "clinical_record_addendums" ADD CONSTRAINT "fk_clinical_record_addendums_clinical_record_id" FOREIGN KEY ("clinic_id","clinical_record_id") REFERENCES "public"."clinical_records"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "clinical_record_addendums" ADD CONSTRAINT "fk_clinical_record_addendums_author_professional_id" FOREIGN KEY ("clinic_id","author_professional_id") REFERENCES "public"."professionals"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "clinical_records" ADD CONSTRAINT "fk_clinical_records_encounter_id" FOREIGN KEY ("clinic_id","encounter_id") REFERENCES "public"."encounters"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "clinical_records" ADD CONSTRAINT "fk_clinical_records_patient_id" FOREIGN KEY ("clinic_id","patient_id") REFERENCES "public"."patients"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "clinical_records" ADD CONSTRAINT "fk_clinical_records_professional_id" FOREIGN KEY ("clinic_id","professional_id") REFERENCES "public"."professionals"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "clinical_records" ADD CONSTRAINT "fk_clinical_records_specialty_id" FOREIGN KEY ("clinic_id","specialty_id") REFERENCES "public"."specialties"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "psychology_record_addendums" ADD CONSTRAINT "fk_psychology_record_addendums_psychology_record_id" FOREIGN KEY ("clinic_id","psychology_record_id") REFERENCES "public"."psychology_records"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "psychology_record_addendums" ADD CONSTRAINT "fk_psychology_record_addendums_psychologist_id" FOREIGN KEY ("clinic_id","psychologist_id") REFERENCES "public"."professionals"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "psychology_records" ADD CONSTRAINT "fk_psychology_records_encounter_id" FOREIGN KEY ("clinic_id","encounter_id") REFERENCES "public"."encounters"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "psychology_records" ADD CONSTRAINT "fk_psychology_records_patient_id" FOREIGN KEY ("clinic_id","patient_id") REFERENCES "public"."patients"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "psychology_records" ADD CONSTRAINT "fk_psychology_records_psychologist_id" FOREIGN KEY ("clinic_id","psychologist_id") REFERENCES "public"."professionals"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "clinical_templates" ADD CONSTRAINT "fk_clinical_templates_professional_id" FOREIGN KEY ("clinic_id","professional_id") REFERENCES "public"."professionals"("clinic_id","id") ON DELETE cascade ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "consent_terms" ADD CONSTRAINT "fk_consent_terms_patient_id" FOREIGN KEY ("clinic_id","patient_id") REFERENCES "public"."patients"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "consent_terms" ADD CONSTRAINT "fk_consent_terms_encounter_id" FOREIGN KEY ("clinic_id","encounter_id") REFERENCES "public"."encounters"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "consent_terms" ADD CONSTRAINT "fk_consent_terms_professional_id" FOREIGN KEY ("clinic_id","professional_id") REFERENCES "public"."professionals"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "document_share_links" ADD CONSTRAINT "fk_document_share_links_document_id" FOREIGN KEY ("clinic_id","document_id") REFERENCES "public"."clinical_documents"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "exam_orders" ADD CONSTRAINT "fk_exam_orders_patient_id" FOREIGN KEY ("clinic_id","patient_id") REFERENCES "public"."patients"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "exam_orders" ADD CONSTRAINT "fk_exam_orders_encounter_id" FOREIGN KEY ("clinic_id","encounter_id") REFERENCES "public"."encounters"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "exam_orders" ADD CONSTRAINT "fk_exam_orders_source_document_id" FOREIGN KEY ("clinic_id","source_document_id") REFERENCES "public"."clinical_documents"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "exam_orders" ADD CONSTRAINT "fk_exam_orders_requested_by_professional_id" FOREIGN KEY ("clinic_id","requested_by_professional_id") REFERENCES "public"."professionals"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "exam_orders" ADD CONSTRAINT "fk_exam_orders_result_attachment_id" FOREIGN KEY ("clinic_id","result_attachment_id") REFERENCES "public"."attachments"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "exam_orders" ADD CONSTRAINT "fk_exam_orders_reviewed_by_professional_id" FOREIGN KEY ("clinic_id","reviewed_by_professional_id") REFERENCES "public"."professionals"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "internal_referrals" ADD CONSTRAINT "fk_internal_referrals_patient_id" FOREIGN KEY ("clinic_id","patient_id") REFERENCES "public"."patients"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "internal_referrals" ADD CONSTRAINT "fk_internal_referrals_source_encounter_id" FOREIGN KEY ("clinic_id","source_encounter_id") REFERENCES "public"."encounters"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "internal_referrals" ADD CONSTRAINT "fk_internal_referrals_from_professional_id" FOREIGN KEY ("clinic_id","from_professional_id") REFERENCES "public"."professionals"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "internal_referrals" ADD CONSTRAINT "fk_internal_referrals_target_specialty_id" FOREIGN KEY ("clinic_id","target_specialty_id") REFERENCES "public"."specialties"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "internal_referrals" ADD CONSTRAINT "fk_internal_referrals_target_professional_id" FOREIGN KEY ("clinic_id","target_professional_id") REFERENCES "public"."professionals"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "patient_medications" ADD CONSTRAINT "fk_patient_medications_patient_id" FOREIGN KEY ("clinic_id","patient_id") REFERENCES "public"."patients"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "patient_medications" ADD CONSTRAINT "fk_patient_medications_recorded_by_professional_id" FOREIGN KEY ("clinic_id","recorded_by_professional_id") REFERENCES "public"."professionals"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "patient_onboarding_links" ADD CONSTRAINT "fk_patient_onboarding_links_patient_id" FOREIGN KEY ("clinic_id","patient_id") REFERENCES "public"."patients"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "fk_payments_patient_id" FOREIGN KEY ("clinic_id","patient_id") REFERENCES "public"."patients"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "fk_payments_appointment_id" FOREIGN KEY ("clinic_id","appointment_id") REFERENCES "public"."appointments"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "fk_payments_encounter_id" FOREIGN KEY ("clinic_id","encounter_id") REFERENCES "public"."encounters"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "schedule_blocks" ADD CONSTRAINT "fk_schedule_blocks_professional_id" FOREIGN KEY ("clinic_id","professional_id") REFERENCES "public"."professionals"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "service_prices" ADD CONSTRAINT "fk_service_prices_specialty_id" FOREIGN KEY ("clinic_id","specialty_id") REFERENCES "public"."specialties"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "patient_allergy_reports" ADD CONSTRAINT "fk_patient_allergy_reports_patient_id" FOREIGN KEY ("clinic_id","patient_id") REFERENCES "public"."patients"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "patient_allergy_reports" ADD CONSTRAINT "fk_patient_allergy_reports_onboarding_link_id" FOREIGN KEY ("clinic_id","onboarding_link_id") REFERENCES "public"."patient_onboarding_links"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "patient_allergy_reports" ADD CONSTRAINT "fk_patient_allergy_reports_reviewed_by_professional_id" FOREIGN KEY ("clinic_id","reviewed_by_professional_id") REFERENCES "public"."professionals"("clinic_id","id") ON DELETE no action ON UPDATE no action NOT VALID;
--> statement-breakpoint
ALTER TABLE "professional_schedules" DROP CONSTRAINT "professional_schedules_professional_id_professionals_id_fk";
--> statement-breakpoint
ALTER TABLE "professional_schedules" DROP CONSTRAINT "professional_schedules_specialty_id_specialties_id_fk";
--> statement-breakpoint
ALTER TABLE "professional_schedules" DROP CONSTRAINT "professional_schedules_room_id_rooms_id_fk";
--> statement-breakpoint
ALTER TABLE "professional_specialties" DROP CONSTRAINT "professional_specialties_professional_id_professionals_id_fk";
--> statement-breakpoint
ALTER TABLE "professional_specialties" DROP CONSTRAINT "professional_specialties_specialty_id_specialties_id_fk";
--> statement-breakpoint
ALTER TABLE "professionals" DROP CONSTRAINT "professionals_default_room_id_rooms_id_fk";
--> statement-breakpoint
ALTER TABLE "patient_allergies" DROP CONSTRAINT "patient_allergies_patient_id_patients_id_fk";
--> statement-breakpoint
ALTER TABLE "patient_allergies" DROP CONSTRAINT "patient_allergies_recorded_by_professionals_id_fk";
--> statement-breakpoint
ALTER TABLE "patient_conditions" DROP CONSTRAINT "patient_conditions_patient_id_patients_id_fk";
--> statement-breakpoint
ALTER TABLE "patient_conditions" DROP CONSTRAINT "patient_conditions_recorded_by_professionals_id_fk";
--> statement-breakpoint
ALTER TABLE "appointments" DROP CONSTRAINT "appointments_patient_id_patients_id_fk";
--> statement-breakpoint
ALTER TABLE "appointments" DROP CONSTRAINT "appointments_professional_id_professionals_id_fk";
--> statement-breakpoint
ALTER TABLE "appointments" DROP CONSTRAINT "appointments_specialty_id_specialties_id_fk";
--> statement-breakpoint
ALTER TABLE "appointments" DROP CONSTRAINT "appointments_room_id_rooms_id_fk";
--> statement-breakpoint
ALTER TABLE "encounters" DROP CONSTRAINT "encounters_appointment_id_appointments_id_fk";
--> statement-breakpoint
ALTER TABLE "encounters" DROP CONSTRAINT "encounters_patient_id_patients_id_fk";
--> statement-breakpoint
ALTER TABLE "encounters" DROP CONSTRAINT "encounters_professional_id_professionals_id_fk";
--> statement-breakpoint
ALTER TABLE "encounters" DROP CONSTRAINT "encounters_specialty_id_specialties_id_fk";
--> statement-breakpoint
ALTER TABLE "encounters" DROP CONSTRAINT "encounters_room_id_rooms_id_fk";
--> statement-breakpoint
ALTER TABLE "attachments" DROP CONSTRAINT "attachments_patient_id_patients_id_fk";
--> statement-breakpoint
ALTER TABLE "attachments" DROP CONSTRAINT "attachments_encounter_id_encounters_id_fk";
--> statement-breakpoint
ALTER TABLE "attachments" DROP CONSTRAINT "attachments_clinical_record_id_clinical_records_id_fk";
--> statement-breakpoint
ALTER TABLE "clinical_document_files" DROP CONSTRAINT "clinical_document_files_document_id_clinical_documents_id_fk";
--> statement-breakpoint
ALTER TABLE "clinical_documents" DROP CONSTRAINT "clinical_documents_encounter_id_encounters_id_fk";
--> statement-breakpoint
ALTER TABLE "clinical_documents" DROP CONSTRAINT "clinical_documents_patient_id_patients_id_fk";
--> statement-breakpoint
ALTER TABLE "clinical_documents" DROP CONSTRAINT "clinical_documents_professional_id_professionals_id_fk";
--> statement-breakpoint
ALTER TABLE "clinical_record_addendums" DROP CONSTRAINT "clinical_record_addendums_clinical_record_id_clinical_records_id_fk";
--> statement-breakpoint
ALTER TABLE "clinical_record_addendums" DROP CONSTRAINT "clinical_record_addendums_author_professional_id_professionals_id_fk";
--> statement-breakpoint
ALTER TABLE "clinical_records" DROP CONSTRAINT "clinical_records_encounter_id_encounters_id_fk";
--> statement-breakpoint
ALTER TABLE "clinical_records" DROP CONSTRAINT "clinical_records_patient_id_patients_id_fk";
--> statement-breakpoint
ALTER TABLE "clinical_records" DROP CONSTRAINT "clinical_records_professional_id_professionals_id_fk";
--> statement-breakpoint
ALTER TABLE "clinical_records" DROP CONSTRAINT "clinical_records_specialty_id_specialties_id_fk";
--> statement-breakpoint
ALTER TABLE "psychology_record_addendums" DROP CONSTRAINT "psychology_record_addendums_psychology_record_id_psychology_records_id_fk";
--> statement-breakpoint
ALTER TABLE "psychology_record_addendums" DROP CONSTRAINT "psychology_record_addendums_psychologist_id_professionals_id_fk";
--> statement-breakpoint
ALTER TABLE "psychology_records" DROP CONSTRAINT "psychology_records_encounter_id_encounters_id_fk";
--> statement-breakpoint
ALTER TABLE "psychology_records" DROP CONSTRAINT "psychology_records_patient_id_patients_id_fk";
--> statement-breakpoint
ALTER TABLE "psychology_records" DROP CONSTRAINT "psychology_records_psychologist_id_professionals_id_fk";
--> statement-breakpoint
ALTER TABLE "clinical_templates" DROP CONSTRAINT "clinical_templates_professional_id_professionals_id_fk";
--> statement-breakpoint
ALTER TABLE "consent_terms" DROP CONSTRAINT "consent_terms_patient_id_patients_id_fk";
--> statement-breakpoint
ALTER TABLE "consent_terms" DROP CONSTRAINT "consent_terms_encounter_id_encounters_id_fk";
--> statement-breakpoint
ALTER TABLE "consent_terms" DROP CONSTRAINT "consent_terms_professional_id_professionals_id_fk";
--> statement-breakpoint
ALTER TABLE "document_share_links" DROP CONSTRAINT "document_share_links_document_id_clinical_documents_id_fk";
--> statement-breakpoint
ALTER TABLE "exam_orders" DROP CONSTRAINT "exam_orders_patient_id_patients_id_fk";
--> statement-breakpoint
ALTER TABLE "exam_orders" DROP CONSTRAINT "exam_orders_encounter_id_encounters_id_fk";
--> statement-breakpoint
ALTER TABLE "exam_orders" DROP CONSTRAINT "exam_orders_source_document_id_clinical_documents_id_fk";
--> statement-breakpoint
ALTER TABLE "exam_orders" DROP CONSTRAINT "exam_orders_requested_by_professional_id_professionals_id_fk";
--> statement-breakpoint
ALTER TABLE "exam_orders" DROP CONSTRAINT "exam_orders_result_attachment_id_attachments_id_fk";
--> statement-breakpoint
ALTER TABLE "exam_orders" DROP CONSTRAINT "exam_orders_reviewed_by_professional_id_professionals_id_fk";
--> statement-breakpoint
ALTER TABLE "internal_referrals" DROP CONSTRAINT "internal_referrals_patient_id_patients_id_fk";
--> statement-breakpoint
ALTER TABLE "internal_referrals" DROP CONSTRAINT "internal_referrals_source_encounter_id_encounters_id_fk";
--> statement-breakpoint
ALTER TABLE "internal_referrals" DROP CONSTRAINT "internal_referrals_from_professional_id_professionals_id_fk";
--> statement-breakpoint
ALTER TABLE "internal_referrals" DROP CONSTRAINT "internal_referrals_target_specialty_id_specialties_id_fk";
--> statement-breakpoint
ALTER TABLE "internal_referrals" DROP CONSTRAINT "internal_referrals_target_professional_id_professionals_id_fk";
--> statement-breakpoint
ALTER TABLE "patient_medications" DROP CONSTRAINT "patient_medications_patient_id_patients_id_fk";
--> statement-breakpoint
ALTER TABLE "patient_medications" DROP CONSTRAINT "patient_medications_recorded_by_professional_id_professionals_id_fk";
--> statement-breakpoint
ALTER TABLE "patient_onboarding_links" DROP CONSTRAINT "patient_onboarding_links_patient_id_patients_id_fk";
--> statement-breakpoint
ALTER TABLE "payments" DROP CONSTRAINT "payments_patient_id_patients_id_fk";
--> statement-breakpoint
ALTER TABLE "payments" DROP CONSTRAINT "payments_appointment_id_appointments_id_fk";
--> statement-breakpoint
ALTER TABLE "payments" DROP CONSTRAINT "payments_encounter_id_encounters_id_fk";
--> statement-breakpoint
ALTER TABLE "schedule_blocks" DROP CONSTRAINT "schedule_blocks_professional_id_professionals_id_fk";
--> statement-breakpoint
ALTER TABLE "service_prices" DROP CONSTRAINT "service_prices_specialty_id_specialties_id_fk";
--> statement-breakpoint
ALTER TABLE "patient_allergy_reports" DROP CONSTRAINT "patient_allergy_reports_patient_id_patients_id_fk";
--> statement-breakpoint
ALTER TABLE "patient_allergy_reports" DROP CONSTRAINT "patient_allergy_reports_onboarding_link_id_patient_onboarding_links_id_fk";
--> statement-breakpoint
ALTER TABLE "patient_allergy_reports" DROP CONSTRAINT "patient_allergy_reports_reviewed_by_professional_id_professionals_id_fk";
--> statement-breakpoint
-- Clinic nº 1 holds every existing row, so each check passes.
ALTER TABLE "professional_schedules" VALIDATE CONSTRAINT "fk_professional_schedules_professional_id";
--> statement-breakpoint
ALTER TABLE "professional_schedules" VALIDATE CONSTRAINT "fk_professional_schedules_specialty_id";
--> statement-breakpoint
ALTER TABLE "professional_schedules" VALIDATE CONSTRAINT "fk_professional_schedules_room_id";
--> statement-breakpoint
ALTER TABLE "professional_specialties" VALIDATE CONSTRAINT "fk_professional_specialties_professional_id";
--> statement-breakpoint
ALTER TABLE "professional_specialties" VALIDATE CONSTRAINT "fk_professional_specialties_specialty_id";
--> statement-breakpoint
ALTER TABLE "professionals" VALIDATE CONSTRAINT "fk_professionals_default_room_id";
--> statement-breakpoint
ALTER TABLE "patient_allergies" VALIDATE CONSTRAINT "fk_patient_allergies_patient_id";
--> statement-breakpoint
ALTER TABLE "patient_allergies" VALIDATE CONSTRAINT "fk_patient_allergies_recorded_by";
--> statement-breakpoint
ALTER TABLE "patient_conditions" VALIDATE CONSTRAINT "fk_patient_conditions_patient_id";
--> statement-breakpoint
ALTER TABLE "patient_conditions" VALIDATE CONSTRAINT "fk_patient_conditions_recorded_by";
--> statement-breakpoint
ALTER TABLE "appointments" VALIDATE CONSTRAINT "fk_appointments_patient_id";
--> statement-breakpoint
ALTER TABLE "appointments" VALIDATE CONSTRAINT "fk_appointments_professional_id";
--> statement-breakpoint
ALTER TABLE "appointments" VALIDATE CONSTRAINT "fk_appointments_specialty_id";
--> statement-breakpoint
ALTER TABLE "appointments" VALIDATE CONSTRAINT "fk_appointments_room_id";
--> statement-breakpoint
ALTER TABLE "encounters" VALIDATE CONSTRAINT "fk_encounters_appointment_id";
--> statement-breakpoint
ALTER TABLE "encounters" VALIDATE CONSTRAINT "fk_encounters_patient_id";
--> statement-breakpoint
ALTER TABLE "encounters" VALIDATE CONSTRAINT "fk_encounters_professional_id";
--> statement-breakpoint
ALTER TABLE "encounters" VALIDATE CONSTRAINT "fk_encounters_specialty_id";
--> statement-breakpoint
ALTER TABLE "encounters" VALIDATE CONSTRAINT "fk_encounters_room_id";
--> statement-breakpoint
ALTER TABLE "attachments" VALIDATE CONSTRAINT "fk_attachments_patient_id";
--> statement-breakpoint
ALTER TABLE "attachments" VALIDATE CONSTRAINT "fk_attachments_encounter_id";
--> statement-breakpoint
ALTER TABLE "attachments" VALIDATE CONSTRAINT "fk_attachments_clinical_record_id";
--> statement-breakpoint
ALTER TABLE "clinical_document_files" VALIDATE CONSTRAINT "fk_clinical_document_files_document_id";
--> statement-breakpoint
ALTER TABLE "clinical_documents" VALIDATE CONSTRAINT "fk_clinical_documents_encounter_id";
--> statement-breakpoint
ALTER TABLE "clinical_documents" VALIDATE CONSTRAINT "fk_clinical_documents_patient_id";
--> statement-breakpoint
ALTER TABLE "clinical_documents" VALIDATE CONSTRAINT "fk_clinical_documents_professional_id";
--> statement-breakpoint
ALTER TABLE "clinical_record_addendums" VALIDATE CONSTRAINT "fk_clinical_record_addendums_clinical_record_id";
--> statement-breakpoint
ALTER TABLE "clinical_record_addendums" VALIDATE CONSTRAINT "fk_clinical_record_addendums_author_professional_id";
--> statement-breakpoint
ALTER TABLE "clinical_records" VALIDATE CONSTRAINT "fk_clinical_records_encounter_id";
--> statement-breakpoint
ALTER TABLE "clinical_records" VALIDATE CONSTRAINT "fk_clinical_records_patient_id";
--> statement-breakpoint
ALTER TABLE "clinical_records" VALIDATE CONSTRAINT "fk_clinical_records_professional_id";
--> statement-breakpoint
ALTER TABLE "clinical_records" VALIDATE CONSTRAINT "fk_clinical_records_specialty_id";
--> statement-breakpoint
ALTER TABLE "psychology_record_addendums" VALIDATE CONSTRAINT "fk_psychology_record_addendums_psychology_record_id";
--> statement-breakpoint
ALTER TABLE "psychology_record_addendums" VALIDATE CONSTRAINT "fk_psychology_record_addendums_psychologist_id";
--> statement-breakpoint
ALTER TABLE "psychology_records" VALIDATE CONSTRAINT "fk_psychology_records_encounter_id";
--> statement-breakpoint
ALTER TABLE "psychology_records" VALIDATE CONSTRAINT "fk_psychology_records_patient_id";
--> statement-breakpoint
ALTER TABLE "psychology_records" VALIDATE CONSTRAINT "fk_psychology_records_psychologist_id";
--> statement-breakpoint
ALTER TABLE "clinical_templates" VALIDATE CONSTRAINT "fk_clinical_templates_professional_id";
--> statement-breakpoint
ALTER TABLE "consent_terms" VALIDATE CONSTRAINT "fk_consent_terms_patient_id";
--> statement-breakpoint
ALTER TABLE "consent_terms" VALIDATE CONSTRAINT "fk_consent_terms_encounter_id";
--> statement-breakpoint
ALTER TABLE "consent_terms" VALIDATE CONSTRAINT "fk_consent_terms_professional_id";
--> statement-breakpoint
ALTER TABLE "document_share_links" VALIDATE CONSTRAINT "fk_document_share_links_document_id";
--> statement-breakpoint
ALTER TABLE "exam_orders" VALIDATE CONSTRAINT "fk_exam_orders_patient_id";
--> statement-breakpoint
ALTER TABLE "exam_orders" VALIDATE CONSTRAINT "fk_exam_orders_encounter_id";
--> statement-breakpoint
ALTER TABLE "exam_orders" VALIDATE CONSTRAINT "fk_exam_orders_source_document_id";
--> statement-breakpoint
ALTER TABLE "exam_orders" VALIDATE CONSTRAINT "fk_exam_orders_requested_by_professional_id";
--> statement-breakpoint
ALTER TABLE "exam_orders" VALIDATE CONSTRAINT "fk_exam_orders_result_attachment_id";
--> statement-breakpoint
ALTER TABLE "exam_orders" VALIDATE CONSTRAINT "fk_exam_orders_reviewed_by_professional_id";
--> statement-breakpoint
ALTER TABLE "internal_referrals" VALIDATE CONSTRAINT "fk_internal_referrals_patient_id";
--> statement-breakpoint
ALTER TABLE "internal_referrals" VALIDATE CONSTRAINT "fk_internal_referrals_source_encounter_id";
--> statement-breakpoint
ALTER TABLE "internal_referrals" VALIDATE CONSTRAINT "fk_internal_referrals_from_professional_id";
--> statement-breakpoint
ALTER TABLE "internal_referrals" VALIDATE CONSTRAINT "fk_internal_referrals_target_specialty_id";
--> statement-breakpoint
ALTER TABLE "internal_referrals" VALIDATE CONSTRAINT "fk_internal_referrals_target_professional_id";
--> statement-breakpoint
ALTER TABLE "patient_medications" VALIDATE CONSTRAINT "fk_patient_medications_patient_id";
--> statement-breakpoint
ALTER TABLE "patient_medications" VALIDATE CONSTRAINT "fk_patient_medications_recorded_by_professional_id";
--> statement-breakpoint
ALTER TABLE "patient_onboarding_links" VALIDATE CONSTRAINT "fk_patient_onboarding_links_patient_id";
--> statement-breakpoint
ALTER TABLE "payments" VALIDATE CONSTRAINT "fk_payments_patient_id";
--> statement-breakpoint
ALTER TABLE "payments" VALIDATE CONSTRAINT "fk_payments_appointment_id";
--> statement-breakpoint
ALTER TABLE "payments" VALIDATE CONSTRAINT "fk_payments_encounter_id";
--> statement-breakpoint
ALTER TABLE "schedule_blocks" VALIDATE CONSTRAINT "fk_schedule_blocks_professional_id";
--> statement-breakpoint
ALTER TABLE "service_prices" VALIDATE CONSTRAINT "fk_service_prices_specialty_id";
--> statement-breakpoint
ALTER TABLE "patient_allergy_reports" VALIDATE CONSTRAINT "fk_patient_allergy_reports_patient_id";
--> statement-breakpoint
ALTER TABLE "patient_allergy_reports" VALIDATE CONSTRAINT "fk_patient_allergy_reports_onboarding_link_id";
--> statement-breakpoint
ALTER TABLE "patient_allergy_reports" VALIDATE CONSTRAINT "fk_patient_allergy_reports_reviewed_by_professional_id";
--> statement-breakpoint
-- clinic_id defaults to the scope's clinic only. Outside a TenantScope it is NULL, so an INSERT
-- into a clinic table fails on NOT NULL; audit_logs (nullable) records a platform event.
ALTER TABLE "user_roles" ALTER COLUMN "clinic_id" SET DEFAULT app_current_clinic_id();
--> statement-breakpoint
ALTER TABLE "professional_schedules" ALTER COLUMN "clinic_id" SET DEFAULT app_current_clinic_id();
--> statement-breakpoint
ALTER TABLE "professional_specialties" ALTER COLUMN "clinic_id" SET DEFAULT app_current_clinic_id();
--> statement-breakpoint
ALTER TABLE "professionals" ALTER COLUMN "clinic_id" SET DEFAULT app_current_clinic_id();
--> statement-breakpoint
ALTER TABLE "rooms" ALTER COLUMN "clinic_id" SET DEFAULT app_current_clinic_id();
--> statement-breakpoint
ALTER TABLE "specialties" ALTER COLUMN "clinic_id" SET DEFAULT app_current_clinic_id();
--> statement-breakpoint
ALTER TABLE "patient_allergies" ALTER COLUMN "clinic_id" SET DEFAULT app_current_clinic_id();
--> statement-breakpoint
ALTER TABLE "patient_conditions" ALTER COLUMN "clinic_id" SET DEFAULT app_current_clinic_id();
--> statement-breakpoint
ALTER TABLE "patients" ALTER COLUMN "clinic_id" SET DEFAULT app_current_clinic_id();
--> statement-breakpoint
ALTER TABLE "appointments" ALTER COLUMN "clinic_id" SET DEFAULT app_current_clinic_id();
--> statement-breakpoint
ALTER TABLE "encounters" ALTER COLUMN "clinic_id" SET DEFAULT app_current_clinic_id();
--> statement-breakpoint
ALTER TABLE "attachments" ALTER COLUMN "clinic_id" SET DEFAULT app_current_clinic_id();
--> statement-breakpoint
ALTER TABLE "clinical_document_files" ALTER COLUMN "clinic_id" SET DEFAULT app_current_clinic_id();
--> statement-breakpoint
ALTER TABLE "clinical_documents" ALTER COLUMN "clinic_id" SET DEFAULT app_current_clinic_id();
--> statement-breakpoint
ALTER TABLE "clinical_record_addendums" ALTER COLUMN "clinic_id" SET DEFAULT app_current_clinic_id();
--> statement-breakpoint
ALTER TABLE "clinical_records" ALTER COLUMN "clinic_id" SET DEFAULT app_current_clinic_id();
--> statement-breakpoint
ALTER TABLE "psychology_record_addendums" ALTER COLUMN "clinic_id" SET DEFAULT app_current_clinic_id();
--> statement-breakpoint
ALTER TABLE "psychology_records" ALTER COLUMN "clinic_id" SET DEFAULT app_current_clinic_id();
--> statement-breakpoint
ALTER TABLE "audit_logs" ALTER COLUMN "clinic_id" SET DEFAULT app_current_clinic_id();
--> statement-breakpoint
ALTER TABLE "clinical_templates" ALTER COLUMN "clinic_id" SET DEFAULT app_current_clinic_id();
--> statement-breakpoint
ALTER TABLE "consent_terms" ALTER COLUMN "clinic_id" SET DEFAULT app_current_clinic_id();
--> statement-breakpoint
ALTER TABLE "document_share_links" ALTER COLUMN "clinic_id" SET DEFAULT app_current_clinic_id();
--> statement-breakpoint
ALTER TABLE "exam_orders" ALTER COLUMN "clinic_id" SET DEFAULT app_current_clinic_id();
--> statement-breakpoint
ALTER TABLE "internal_referrals" ALTER COLUMN "clinic_id" SET DEFAULT app_current_clinic_id();
--> statement-breakpoint
ALTER TABLE "patient_medications" ALTER COLUMN "clinic_id" SET DEFAULT app_current_clinic_id();
--> statement-breakpoint
ALTER TABLE "patient_onboarding_links" ALTER COLUMN "clinic_id" SET DEFAULT app_current_clinic_id();
--> statement-breakpoint
ALTER TABLE "payments" ALTER COLUMN "clinic_id" SET DEFAULT app_current_clinic_id();
--> statement-breakpoint
ALTER TABLE "schedule_blocks" ALTER COLUMN "clinic_id" SET DEFAULT app_current_clinic_id();
--> statement-breakpoint
ALTER TABLE "service_prices" ALTER COLUMN "clinic_id" SET DEFAULT app_current_clinic_id();
--> statement-breakpoint
ALTER TABLE "tv_display_devices" ALTER COLUMN "clinic_id" SET DEFAULT app_current_clinic_id();
--> statement-breakpoint
ALTER TABLE "patient_allergy_reports" ALTER COLUMN "clinic_id" SET DEFAULT app_current_clinic_id();
