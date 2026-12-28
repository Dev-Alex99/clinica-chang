import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  inet,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";
import {
  DATA_SUBJECT_REQUEST_STATUSES,
  DATA_SUBJECT_RIGHT_TYPES,
} from "../../lib/privacy/data-subject-request-kinds";
import {
  PRIVACY_DECLARANTS,
  PRIVACY_RECORD_ACTIONS,
  PRIVACY_RECORD_CHANNELS,
  PRIVACY_RECORD_SUBJECTS,
} from "../../lib/privacy/privacy-record-kinds";
import { generateUuidV7 } from "../uuid";
import { users } from "./auth";
import { patients } from "./patients";
import { tenantColumn } from "./tenancy";
import { patientOnboardingLinks } from "./workflow";

export const privacyRecordSubjectEnum = pgEnum("privacy_record_subject", PRIVACY_RECORD_SUBJECTS);
export const privacyRecordActionEnum = pgEnum("privacy_record_action", PRIVACY_RECORD_ACTIONS);
export const privacyRecordChannelEnum = pgEnum("privacy_record_channel", PRIVACY_RECORD_CHANNELS);
export const privacyDeclarantEnum = pgEnum("privacy_declarant", PRIVACY_DECLARANTS);

/**
 * Proof of what the patient declared about their data (LGPD art. 8 §§2 and 5): the acknowledgement
 * of the clinic's privacy notice and each optional consent granted or revoked, with the version of
 * the text, the channel, who declared it and who recorded it. Append-only (trigger): a revocation
 * is a new row, and the current state of a subject is its latest row. A patient with no row has
 * no record ("sem registro"); none is ever inferred.
 */
export const patientPrivacyRecords = pgTable(
  "patient_privacy_records",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    patientId: uuid("patient_id").notNull(),
    subject: privacyRecordSubjectEnum("subject").notNull(),
    action: privacyRecordActionEnum("action").notNull(),
    textVersion: varchar("text_version", { length: 40 }).notNull(),
    channel: privacyRecordChannelEnum("channel").notNull(),
    declarant: privacyDeclarantEnum("declarant").notNull(),
    /** The staff member who recorded it at the reception; `null` on the patient's own link. */
    recordedByUserId: uuid("recorded_by_user_id").references(() => users.id),
    onboardingLinkId: uuid("onboarding_link_id"),
    /** Only for the public link, as the TCLE keeps `signer_ip`; staff IPs stay in `audit_logs`. */
    ipAddress: inet("ip_address"),
    recordedAt: timestamp("recorded_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "fk_patient_privacy_records_patient_id",
      columns: [table.clinicId, table.patientId],
      foreignColumns: [patients.clinicId, patients.id],
    }),
    foreignKey({
      name: "fk_patient_privacy_records_onboarding_link_id",
      columns: [table.clinicId, table.onboardingLinkId],
      foreignColumns: [patientOnboardingLinks.clinicId, patientOnboardingLinks.id],
    }),
    index("idx_patient_privacy_records_patient").on(
      table.clinicId,
      table.patientId,
      table.subject,
      table.recordedAt,
    ),
    check(
      "chk_patient_privacy_records_action",
      sql`(${table.subject} = 'PRIVACY_NOTICE') = (${table.action} = 'ACKNOWLEDGED')`,
    ),
    check(
      "chk_patient_privacy_records_channel",
      sql`(
        ${table.channel} = 'ONBOARDING_LINK'
        AND ${table.onboardingLinkId} IS NOT NULL
        AND ${table.recordedByUserId} IS NULL
      ) OR (
        ${table.channel} = 'RECEPTION'
        AND ${table.onboardingLinkId} IS NULL
        AND ${table.recordedByUserId} IS NOT NULL
        AND ${table.ipAddress} IS NULL
      )`,
    ),
  ],
);

export type PatientPrivacyRecord = typeof patientPrivacyRecords.$inferSelect;

export const dataSubjectRightTypeEnum = pgEnum("data_subject_right_type", DATA_SUBJECT_RIGHT_TYPES);
export const dataSubjectRequestStatusEnum = pgEnum(
  "data_subject_request_status",
  DATA_SUBJECT_REQUEST_STATUSES,
);

/**
 * LGPD Art. 18 data subject requests handled by clinic administration, with the 15-day statutory
 * deadline of LGPD Art. 19, II (`due_at`). Status and response updates are audited; physical
 * deletion is prohibited by trigger (`prevent_append_only_mutation` on DELETE/TRUNCATE) and by
 * least-privilege grants (no DELETE for `clinica_chang_app`) to preserve the LGPD accountability
 * trail.
 */
export const dataSubjectRequests = pgTable(
  "data_subject_requests",
  {
    id: uuid("id")
      .primaryKey()
      .$defaultFn(() => generateUuidV7()),
    clinicId: tenantColumn(),
    patientId: uuid("patient_id").notNull(),
    rightType: dataSubjectRightTypeEnum("right_type").notNull(),
    status: dataSubjectRequestStatusEnum("status").notNull().default("OPEN"),
    requestedAt: timestamp("requested_at", { withTimezone: true, mode: "date" })
      .notNull()
      .defaultNow(),
    dueAt: timestamp("due_at", { withTimezone: true, mode: "date" })
      .notNull()
      .default(sql`now() + interval '15 days'`),
    identityVerifiedAt: timestamp("identity_verified_at", { withTimezone: true, mode: "date" }),
    identityVerificationMethod: varchar("identity_verification_method", { length: 240 }),
    requestNotes: text("request_notes"),
    responseSummary: text("response_summary"),
    respondedAt: timestamp("responded_at", { withTimezone: true, mode: "date" }),
    createdByUserId: uuid("created_by_user_id")
      .notNull()
      .references(() => users.id),
    handledByUserId: uuid("handled_by_user_id").references(() => users.id),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "fk_data_subject_requests_patient_id",
      columns: [table.clinicId, table.patientId],
      foreignColumns: [patients.clinicId, patients.id],
    }),
    index("idx_data_subject_requests_clinic_status_due").on(
      table.clinicId,
      table.status,
      table.dueAt,
    ),
    index("idx_data_subject_requests_clinic_patient").on(
      table.clinicId,
      table.patientId,
      table.requestedAt,
    ),
    check(
      "chk_data_subject_requests_due_after_requested",
      sql`${table.dueAt} >= ${table.requestedAt}`,
    ),
    check(
      "chk_data_subject_requests_identity_pair",
      sql`(${table.identityVerifiedAt} IS NULL) = (${table.identityVerificationMethod} IS NULL)`,
    ),
    check(
      "chk_data_subject_requests_closed_state",
      sql`(
        ${table.status} IN ('OPEN', 'IN_PROGRESS')
        AND ${table.respondedAt} IS NULL
      ) OR (
        ${table.status} IN ('FULFILLED', 'DENIED')
        AND ${table.identityVerifiedAt} IS NOT NULL
        AND ${table.identityVerificationMethod} IS NOT NULL
        AND ${table.responseSummary} IS NOT NULL
        AND length(btrim(${table.responseSummary})) > 0
        AND ${table.respondedAt} IS NOT NULL
        AND ${table.handledByUserId} IS NOT NULL
      )`,
    ),
  ],
);

export type DataSubjectRequest = typeof dataSubjectRequests.$inferSelect;
