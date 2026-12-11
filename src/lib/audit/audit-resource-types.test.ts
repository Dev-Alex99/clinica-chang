import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { listAuditLogs, listAuditLogsFilterSchema } from "@/lib/admin/audit-console-service";
import type { AuthActor } from "@/lib/auth/roles";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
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
  let databases: TestDatabases;
  let clinic: TestClinic;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
  });

  afterAll(async () => {
    await databases.end();
  });

  it("rejects a non-canonical resource type at compile time and at runtime, writing nothing", async () => {
    const resourceId = generateUuidV7();

    await expect(
      clinic.scope.run((tx) =>
        recordAuditEvent(tx, {
          action: "PATIENT_VIEWED",
          // @ts-expect-error -- "PATIENT" is the legacy uppercase variant; the canonical type is "patient"
          resourceType: "PATIENT",
          resourceId,
        }),
      ),
    ).rejects.toThrow();

    const rows = await databases.owner
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(eq(auditLogs.resourceId, resourceId));
    expect(rows).toHaveLength(0);
  });

  it("finds historical rows stored under a legacy spelling when filtering by the canonical type, without rewriting them", async () => {
    const patientId = generateUuidV7();
    const legacyRowId = generateUuidV7();
    // Historical rows predate the registry, so they can only be reproduced with a raw insert.
    await databases.owner.insert(auditLogs).values({
      id: legacyRowId,
      clinicId: clinic.clinicId,
      action: "PATIENT_CREATED",
      resourceType: "PATIENT",
      resourceId: patientId,
      patientId,
    });
    const canonicalRow = await clinic.scope.run((tx) =>
      recordAuditEvent(tx, {
        action: "PATIENT_VIEWED",
        resourceType: "patient",
        resourceId: patientId,
        patientId,
      }),
    );

    const result = await listAuditLogs(clinic.scope, ADMIN_ACTOR, {
      resourceType: "patient",
      patientId,
    });
    expect(result.items.map((item) => item.id).sort()).toEqual(
      [legacyRowId, canonicalRow.id].sort(),
    );

    const [storedLegacyRow] = await databases.owner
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
