import { z } from "zod";

/**
 * The professional's inbox (spec 03, D6): derived from existing rows, never stored. Each item is
 * metadata only (ids, the patient's display name and dates), never clinical content: no SOAP, no
 * exam name or result, no consent text, no referral note. The schemas are `.strict()`, so a field
 * that is not listed here fails to parse. This module has no server dependencies so client
 * components can import it.
 */
export const INBOX_ITEM_KINDS = [
  "UNSIGNED_DRAFT",
  "EXAM_RESULT_TO_REVIEW",
  "PENDING_CONSENT",
  "INCOMING_REFERRAL",
  "UNSIGNED_PSYCHOLOGY_DRAFT",
] as const;

export type InboxItemKind = (typeof INBOX_ITEM_KINDS)[number];

const uuid = z.string().uuid();
const patientDisplayName = z.string().min(1);
const instant = z.string().datetime();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const inboxItemSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("UNSIGNED_DRAFT"),
      encounterId: uuid,
      patientId: uuid,
      patientDisplayName,
      encounterDate: instant,
    })
    .strict(),
  z
    .object({
      kind: z.literal("EXAM_RESULT_TO_REVIEW"),
      examOrderId: uuid,
      patientId: uuid,
      patientDisplayName,
      resultDate: isoDate,
      /** "Valores alterados": a value the doctor recorded reads out of its range (spec 04, D4). */
      abnormalValues: z.boolean(),
      /** "Valor crítico": a value is beyond a panic limit (ticket 21, L3). */
      criticalValues: z.boolean(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("PENDING_CONSENT"),
      consentTermId: uuid,
      patientId: uuid,
      patientDisplayName,
      createdAt: instant,
      expiresAt: instant,
      blocked: z.boolean(),
    })
    .strict(),
  z
    .object({
      kind: z.literal("INCOMING_REFERRAL"),
      referralId: uuid,
      patientId: uuid,
      patientDisplayName,
      fromProfessionalName: z.string().min(1),
      createdAt: instant,
    })
    .strict(),
  z
    .object({
      kind: z.literal("UNSIGNED_PSYCHOLOGY_DRAFT"),
      encounterId: uuid,
      patientId: uuid,
      patientDisplayName,
      encounterDate: instant,
    })
    .strict(),
]);

export type InboxItem = z.infer<typeof inboxItemSchema>;

export type InboxCounts = Readonly<Record<InboxItemKind, number>>;

export const inboxCountsSchema = z
  .object({
    UNSIGNED_DRAFT: z.number().int().nonnegative(),
    EXAM_RESULT_TO_REVIEW: z.number().int().nonnegative(),
    PENDING_CONSENT: z.number().int().nonnegative(),
    INCOMING_REFERRAL: z.number().int().nonnegative(),
    UNSIGNED_PSYCHOLOGY_DRAFT: z.number().int().nonnegative(),
  })
  .strict();

export const professionalInboxSchema = z
  .object({
    items: z.array(inboxItemSchema),
    counts: inboxCountsSchema,
    total: z.number().int().nonnegative(),
  })
  .strict();

export type ProfessionalInbox = z.infer<typeof professionalInboxSchema>;

export const inboxCountSummarySchema = z
  .object({
    counts: inboxCountsSchema,
    total: z.number().int().nonnegative(),
  })
  .strict();

export type InboxCountSummary = z.infer<typeof inboxCountSummarySchema>;

/** Counts per kind and their total, for the items of one inbox. */
export function countInboxItems(items: readonly InboxItem[]): InboxCountSummary {
  const counts: Record<InboxItemKind, number> = {
    UNSIGNED_DRAFT: 0,
    EXAM_RESULT_TO_REVIEW: 0,
    PENDING_CONSENT: 0,
    INCOMING_REFERRAL: 0,
    UNSIGNED_PSYCHOLOGY_DRAFT: 0,
  };
  for (const item of items) {
    counts[item.kind] += 1;
  }
  return { counts, total: items.length };
}
