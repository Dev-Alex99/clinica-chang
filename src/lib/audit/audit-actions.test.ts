import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { asPlatformDb } from "@/db";
import type { PlatformDb } from "@/db";
import * as schema from "@/db/schema";
import { auditLogs } from "@/db/schema";
import { LEGACY_CLINIC_ID } from "@/db/clinic-id";
import { createTenantScope } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import { listAuditLogsFilterSchema } from "@/lib/admin/audit-console-service";
import { AUDIT_ACTION_OPTIONS, getAuditActionLabel } from "./audit-actions";
import { recordAuditEvent, recordPlatformAuditEvent } from "./audit-service";

describe("audit action registry", () => {
  let pool: Pool;
  let db: PlatformDb;

  beforeAll(() => {
    pool = new Pool({ connectionString: inject("testDatabaseUrl") });
    db = asPlatformDb(drizzle(pool, { schema }));
  });

  afterAll(async () => {
    await pool.end();
  });

  it("rejects an unregistered action at compile time and at runtime, writing nothing", async () => {
    const resourceId = generateUuidV7();

    await expect(
      createTenantScope(LEGACY_CLINIC_ID, db).run((tx) =>
        recordAuditEvent(tx, {
          // @ts-expect-error -- "ENCOUNTER_CHECKED_IN" is the stale UI name from defect A9, not a registered action
          action: "ENCOUNTER_CHECKED_IN",
          resourceType: "encounter",
          resourceId,
        }),
      ),
    ).rejects.toThrow();

    const rows = await db
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(eq(auditLogs.resourceId, resourceId));
    expect(rows).toHaveLength(0);
  });

  it("refuses a clinic event with no clinic, at compile time and at runtime, writing nothing", async () => {
    const resourceId = generateUuidV7();

    await expect(
      recordPlatformAuditEvent(db, {
        // @ts-expect-error -- an MFA reset happens in a clinic; with clinic_id NULL the clinic would never see it
        action: "MFA_RESET",
        resourceType: "users",
        resourceId,
      }),
    ).rejects.toThrow();

    const rows = await db
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(eq(auditLogs.resourceId, resourceId));
    expect(rows).toHaveLength(0);
  });

  it("rejects audit console filters for actions the system never records", () => {
    expect(listAuditLogsFilterSchema.safeParse({ action: "ENCOUNTER_CHECKED_IN" }).success).toBe(
      false,
    );
    expect(listAuditLogsFilterSchema.safeParse({ action: "ENCOUNTER_TRANSITIONED" }).success).toBe(
      false,
    );
    expect(listAuditLogsFilterSchema.safeParse({ action: "ENCOUNTER_CHECK_IN" }).success).toBe(
      true,
    );
  });

  it("offers every filter option with a distinct, non-empty pt-BR label", () => {
    const labels = AUDIT_ACTION_OPTIONS.map((option) => option.label);
    expect(labels.every((label) => label.trim().length > 0)).toBe(true);
    expect(new Set(labels).size).toBe(labels.length);
    expect(new Set(AUDIT_ACTION_OPTIONS.map((option) => option.value)).size).toBe(labels.length);
  });

  it("labels stored action codes in pt-BR and shows unregistered legacy codes verbatim", () => {
    expect(getAuditActionLabel("ENCOUNTER_CHECK_IN")).toBe("Check-in realizado");
    expect(getAuditActionLabel("ENCOUNTER_STATUS_CHANGE")).toBe("Status de atendimento alterado");
    expect(getAuditActionLabel("LEGACY_UNKNOWN_ACTION")).toBe("LEGACY_UNKNOWN_ACTION");
  });
});
