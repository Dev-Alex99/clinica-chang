import { sql } from "drizzle-orm";
import { check, foreignKey, index, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { generateUuidV7 } from "../uuid";
import { professionals } from "./clinic";
import { allergyReportSourceEnum, allergyReportStatusEnum } from "./enums";
import { patients } from "./patients";
import { patientOnboardingLinks } from "./workflow";
import { tenantColumn } from "./tenancy";

/**
 * Allergies the patient declared outside a consultation (public pre-registration). They stay
 * unverified until a doctor converts them into `patient_allergies` (CONFIRMED) or dismisses them
 * with a reason. A trigger allows exactly one transition out of `PENDING_REVIEW`.
 */
export const patientAllergyReports = pgTable(
  "patient_allergy_reports",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    patientId: uuid("patient_id").notNull(),
    source: allergyReportSourceEnum("source").notNull(),
    onboardingLinkId: uuid("onboarding_link_id"),
    reportedText: text("reported_text").notNull(),
    reportedAt: timestamp("reported_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    status: allergyReportStatusEnum("status").notNull().default("PENDING_REVIEW"),
    reviewedByProfessionalId: uuid("reviewed_by_professional_id"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true, mode: "date" }),
    dismissReason: text("dismiss_reason"),
    confirmedAllergyIds: uuid("confirmed_allergy_ids").array(),
  },
  (table) => [
    foreignKey({
      name: "fk_patient_allergy_reports_patient_id",
      columns: [table.clinicId, table.patientId],
      foreignColumns: [patients.clinicId, patients.id],
    }),
    foreignKey({
      name: "fk_patient_allergy_reports_onboarding_link_id",
      columns: [table.clinicId, table.onboardingLinkId],
      foreignColumns: [patientOnboardingLinks.clinicId, patientOnboardingLinks.id],
    }),
    foreignKey({
      name: "fk_patient_allergy_reports_reviewed_by_professional_id",
      columns: [table.clinicId, table.reviewedByProfessionalId],
      foreignColumns: [professionals.clinicId, professionals.id],
    }),
    index("idx_patient_allergy_reports_pending")
      .on(table.patientId)
      .where(sql`${table.status} = 'PENDING_REVIEW'`),
    check(
      "chk_patient_allergy_reports_onboarding_link",
      sql`${table.source} <> 'ONBOARDING' OR ${table.onboardingLinkId} IS NOT NULL`,
    ),
    check(
      "chk_patient_allergy_reports_review_state",
      sql`(
        ${table.status} = 'PENDING_REVIEW'
        AND ${table.reviewedByProfessionalId} IS NULL
        AND ${table.reviewedAt} IS NULL
        AND ${table.dismissReason} IS NULL
        AND ${table.confirmedAllergyIds} IS NULL
      ) OR (
        ${table.status} = 'CONFIRMED'
        AND ${table.reviewedByProfessionalId} IS NOT NULL
        AND ${table.reviewedAt} IS NOT NULL
        AND ${table.dismissReason} IS NULL
        AND cardinality(${table.confirmedAllergyIds}) > 0
      ) OR (
        ${table.status} = 'DISMISSED'
        AND ${table.reviewedByProfessionalId} IS NOT NULL
        AND ${table.reviewedAt} IS NOT NULL
        AND ${table.dismissReason} IS NOT NULL
        AND ${table.confirmedAllergyIds} IS NULL
      )`,
    ),
  ],
);

export type PatientAllergyReport = typeof patientAllergyReports.$inferSelect;
