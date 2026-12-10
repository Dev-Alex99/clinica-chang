import { z } from "zod";
import type { AppDatabase } from "@/db";
import type { TenantTx } from "@/db/tenant-scope";
import { auditLogs } from "@/db/schema";
import type { AuditLog } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { auditActionSchema } from "@/lib/audit/audit-actions";
import type { AuditAction } from "@/lib/audit/audit-actions";
import { auditResourceTypeSchema } from "@/lib/audit/audit-resource-types";
import type { AuditResourceType } from "@/lib/audit/audit-resource-types";
import { logger } from "@/lib/logger";

export type AppTransaction = Parameters<Parameters<AppDatabase["transaction"]>[0]>[0];

/**
 * The platform handle (`getPlatformDb()`) or one of its transactions: no clinic is set, so strict
 * RLS shows it no clinic row. Identity (users, sessions) and platform audit events use it.
 */
export type PlatformTx = AppDatabase | AppTransaction;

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
 * Records an append-only audit event in `audit_logs` using a UUIDv7 identifier.
 *
 * Fail-closed invariant (CODING_STANDARDS.md §3.3):
 * Any validation or database error is rethrown without swallowing so that an
 * enclosing PostgreSQL transaction rolls back atomically if auditing fails.
 */
export async function recordAuditEvent(
  dbOrTx: DbOrTx,
  input: AuditEventInput,
): Promise<AuditLog> {
  const parsed = auditEventInputSchema.parse(input);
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
