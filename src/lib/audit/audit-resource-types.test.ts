import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import type { AppDatabase } from "@/db";
import * as schema from "@/db/schema";
import { auditLogs } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { listAuditLogs, listAuditLogsFilterSchema } from "@/lib/admin/admin-service";
import type { AuthActor } from "@/lib/auth/roles";
import { AUDIT_RESOURCE_TYPE_OPTIONS, getAuditResourceTypeLabel } from "./audit-resource-types";
import { recordAuditEvent } from "./audit-service";

const ADMIN_ACTOR: AuthActor = {
  userId: generateUuidV7(),
  roles: ["ADMIN"],
  isActive: true,
  professionalId: null,
  councilType: null,
  councilNumber: null,
};

describe("audit resource type registry", () => {
  let pool: Pool;
  let db: AppDatabase;

  beforeAll(() => {
    pool = new Pool({ connectionString: inject("testDatabaseUrl") });
    db = drizzle(pool, { schema });
  });

  afterAll(async () => {
    await pool.end();
  });

  it("rejects a non-canonical resource type at compile time and at runtime, writing nothing", async () => {
    const resourceId = generateUuidV7();

    await expect(
      recordAuditEvent(db, {
        action: "PATIENT_VIEWED",
        // @ts-expect-error -- "PATIENT" is the legacy uppercase variant; the canonical type is "patient"
        resourceType: "PATIENT",
        resourceId,
      }),
    ).rejects.toThrow();

    const rows = await db
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(eq(auditLogs.resourceId, resourceId));
    expect(rows).toHaveLength(0);
  });

  it("finds historical rows stored under a legacy spelling when filtering by the canonical type, without rewriting them", async () => {
    const testStartedAt = new Date(Date.now() - 1000);
    const patientId = generateUuidV7();
    const legacyRowId = generateUuidV7();
    // Historical rows predate the registry, so they can only be reproduced with a raw insert.
    await db.insert(auditLogs).values({
      id: legacyRowId,
      action: "PATIENT_CREATED",
      resourceType: "PATIENT",
      resourceId: patientId,
      patientId,
    });
    const canonicalRow = await recordAuditEvent(db, {
      action: "PATIENT_VIEWED",
      resourceType: "patient",
      resourceId: patientId,
      patientId,
    });

    const result = await listAuditLogs(ADMIN_ACTOR, { resourceType: "patient", from: testStartedAt, limit: 200 }, db);
    const matchingIds = result.items
      .filter((item) => item.patientId === patientId)
      .map((item) => item.id);
    expect(matchingIds.sort()).toEqual([legacyRowId, canonicalRow.id].sort());

    const [storedLegacyRow] = await db
      .select({ resourceType: auditLogs.resourceType })
      .from(auditLogs)
      .where(eq(auditLogs.id, legacyRowId));
    expect(storedLegacyRow?.resourceType).toBe("PATIENT");
  });

  it("rejects audit console area filters that are not canonical resource types", () => {
    expect(listAuditLogsFilterSchema.safeParse({ resourceType: "PATIENT" }).success).toBe(false);
    expect(listAuditLogsFilterSchema.safeParse({ resourceType: "user" }).success).toBe(false);
    expect(listAuditLogsFilterSchema.safeParse({ resourceType: "patient" }).success).toBe(true);
  });

  it("offers every area filter option with a distinct, non-empty pt-BR label", () => {
    const labels = AUDIT_RESOURCE_TYPE_OPTIONS.map((option) => option.label);
    expect(labels.every((label) => label.trim().length > 0)).toBe(true);
    expect(new Set(labels).size).toBe(labels.length);
    expect(AUDIT_RESOURCE_TYPE_OPTIONS.map((option) => option.value)).toContain("users");
  });

  it("labels legacy spellings with their canonical pt-BR label and shows unknown codes verbatim", () => {
    expect(getAuditResourceTypeLabel("patient")).toBe("Paciente");
    expect(getAuditResourceTypeLabel("PATIENT")).toBe("Paciente");
    expect(getAuditResourceTypeLabel("sessions")).toBe("Sessão");
    expect(getAuditResourceTypeLabel("LEGACY_UNKNOWN_RESOURCE")).toBe("LEGACY_UNKNOWN_RESOURCE");
  });
});
