import { z } from "zod";
import type { PlatformTx } from "@/db";
import type { TenantTx } from "@/db/tenant-scope";
import { auditLogs } from "@/db/schema";
import type { AuditLog } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { auditActionSchema } from "@/lib/audit/audit-actions";
import type { AuditAction } from "@/lib/audit/audit-actions";
import { auditResourceTypeSchema } from "@/lib/audit/audit-resource-types";
import type { AuditResourceType } from "@/lib/audit/audit-resource-types";
import { logger } from "@/lib/logger";

export type { AppTransaction, PlatformTx } from "@/db";

/**
 * A handle for the few helpers shared by clinic and platform code (audit, sessions). Clinic
 * modules take a `TenantTx` instead (spec 02, D4).
 */
export type DbOrTx = TenantTx | PlatformTx;

const auditEventInputSchema = z.object({
  actorId: z.string().uuid().nullable().optional(),
  actorRole: z.string().min(1).max(30).nullable().optional(),
  action: auditActionSchema,
  resourceType: auditResourceTypeSchema,
  resourceId: z.string().uuid().nullable().optional(),
  patientId: z.string().uuid().nullable().optional(),
  ipAddress: z.string().min(1).max(45).nullable().optional(),
  userAgent: z.string().max(1000).nullable().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

export interface AuditEventInput {
  readonly actorId?: string | null;
  readonly actorRole?: string | null;
  readonly action: AuditAction;
  readonly resourceType: AuditResourceType;
  readonly resourceId?: string | null;
  readonly patientId?: string | null;
  readonly ipAddress?: string | null;
  readonly userAgent?: string | null;
  readonly metadata?: Record<string, unknown>;
}

/**
 * Account-level events with no clinic to own them: signing in and out, the account's own
 * second factor and password, a failed invitation code and the operator's account edits. They
 * are stored with `clinic_id` NULL, which no clinic's audit console sees, so nothing that happens
 * to a clinic's data or members belongs here.
 */
export const PLATFORM_AUDIT_ACTIONS = [
  "LOGIN_SUCCESS",
  "LOGIN_FAILED",
  "LOGIN_RATE_LIMITED",
  "LOGOUT",
  "MFA_RATE_LIMITED",
  "MFA_VERIFICATION_FAILED",
  "MFA_RECOVERY_CODE_USED",
  "MFA_ENROLLED",
  "MFA_DEVICE_REMEMBERED",
  "MFA_REMEMBERED_DEVICE_USED",
  "MFA_REMEMBERED_DEVICE_FORGOTTEN",
  "PASSWORD_CHANGE_FAILED",
  "PASSWORD_CHANGED",
  "USER_TERMS_ACCEPTED",
  "INVITATION_ACCEPT_FAILED",
  "PLATFORM_ACCOUNT_UPDATED",
  "CLINIC_EXPORTED",
  "CLINIC_DELETED",
] as const satisfies readonly AuditAction[];

export type PlatformAuditAction = (typeof PLATFORM_AUDIT_ACTIONS)[number];

/** A platform event names no patient: a patient always belongs to a clinic. */
export type PlatformAuditEventInput = Omit<AuditEventInput, "action" | "patientId"> & {
  readonly action: PlatformAuditAction;
};

const platformAuditEventInputSchema = auditEventInputSchema
  .omit({ patientId: true })
  .extend({ action: z.enum(PLATFORM_AUDIT_ACTIONS) });

/**
 * Records an append-only audit event of the clinic of `tx` (its `clinic_id` comes from the
 * tenant scope), using a UUIDv7 identifier. Events of an account with no clinic go through
 * {@link recordPlatformAuditEvent}; the two handles cannot be swapped, so an event about a
 * clinic's data or members cannot be stored where the clinic does not see it.
 *
 * Fail-closed invariant (CODING_STANDARDS.md §3.3):
 * Any validation or database error is rethrown without swallowing so that an
 * enclosing PostgreSQL transaction rolls back atomically if auditing fails.
 */
export async function recordAuditEvent(tx: TenantTx, input: AuditEventInput): Promise<AuditLog> {
  return insertAuditEvent(tx, auditEventInputSchema.parse(input));
}

/**
 * Records an account-level event with no clinic (`clinic_id` NULL). Only the
 * {@link PLATFORM_AUDIT_ACTIONS} pass, at compile time and at run time. Fail-closed like
 * {@link recordAuditEvent}.
 */
export async function recordPlatformAuditEvent(
  tx: PlatformTx,
  input: PlatformAuditEventInput,
): Promise<AuditLog> {
  return insertAuditEvent(tx, platformAuditEventInputSchema.parse(input));
}

type ParsedAuditEvent = Omit<z.output<typeof auditEventInputSchema>, "patientId"> & {
  readonly patientId?: string | null | undefined;
};

async function insertAuditEvent(dbOrTx: DbOrTx, parsed: ParsedAuditEvent): Promise<AuditLog> {
  const id = generateUuidV7();

  try {
    const [created] = await dbOrTx
      .insert(auditLogs)
      .values({
        id,
        actorId: parsed.actorId ?? null,
        actorRole: parsed.actorRole ?? null,
        action: parsed.action,
        resourceType: parsed.resourceType,
        resourceId: parsed.resourceId ?? null,
        patientId: parsed.patientId ?? null,
        ipAddress: parsed.ipAddress ?? null,
        userAgent: parsed.userAgent ?? null,
        metadata: parsed.metadata ?? {},
      })
      .returning();

    if (created === undefined) {
      throw new Error("Audit log insert returned no row");
    }

    return created;
  } catch (error: unknown) {
    logger.error("Failed to record audit event (fail-closed)", {
      auditEventId: id,
      action: parsed.action,
      resourceType: parsed.resourceType,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    throw error;
  }
}
