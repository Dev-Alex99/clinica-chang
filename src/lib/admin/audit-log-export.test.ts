import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { listAuditLogs } from "./audit-console-service";
import { AuditExportTooLargeError, exportAuditLogsCsv } from "./audit-log-export";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-audit-export",
};

function actorWith(userId: string, roles: AuthActor["roles"]): AuthActor {
  return {
    userId,
    roles,
    activeRole: roles[0] ?? "ADMIN",
    isActive: true,
    professionalId: null,
    councilType: null,
    councilNumber: null,
  };
}

/** Ten reads of one chart by the doctor, then one signature, on 10/12 (Bahia), and one on 11/12. */
interface ExportSite {
  readonly clinic: TestClinic;
  readonly admin: AuthActor;
  readonly doctorId: string;
}

async function exportSite(databases: TestDatabases): Promise<ExportSite> {
  const clinic = await createTestClinic(databases);
  const admin = actorWith(await clinic.fixtures.user({ roles: ["ADMIN"] }), ["ADMIN"]);
  const doctorId = await clinic.fixtures.user({ roles: ["DOCTOR"] });
  const patientId = await clinic.fixtures.patient();
  const recordId = generateUuidV7();
  const row = (action: string, createdAt: string) => ({
    id: generateUuidV7(),
    clinicId: clinic.clinicId,
    actorId: doctorId,
    actorRole: "DOCTOR",
    action,
    resourceType: "clinical_record",
    resourceId: recordId,
    patientId,
    // Must never reach the console or the CSV (invariant: ADMIN sees metadata, not content).
    metadata: { subjective: "cefaleia recorrente", fieldCount: 3 },
    createdAt: new Date(createdAt),
  });
  await databases.owner.insert(auditLogs).values([
    ...Array.from({ length: 10 }, (_, index) =>
      row("CLINICAL_RECORD_VIEWED", `2026-12-10T12:${String(10 + index)}:00.000Z`),
    ),
    row("CLINICAL_RECORD_SIGNED", "2026-12-10T12:30:00.000Z"),
    // 23:30 on 11/12 in Bahia (UTC-3), already 12/12 in UTC.
    row("CLINICAL_RECORD_VIEWED", "2026-12-12T02:30:00.000Z"),
  ]);
  return { clinic, admin, doctorId };
}

function csvLines(csv: string): string[] {
  return csv.replace(/^﻿/, "").trimEnd().split("\r\n");
}

describe("audit console filters and CSV export", () => {
  let databases: TestDatabases;
  let site: ExportSite;

  beforeAll(async () => {
    databases = openTestDatabases();
    site = await exportSite(databases);
  });

  afterAll(async () => {
    await databases.end();
  });

  it("filters by kind of activity, person and Bahia calendar days", async () => {
    const reads = await listAuditLogs(site.clinic.scope, site.admin, {
      category: "read",
      actorId: site.doctorId,
    });
    expect(reads.total).toBe(11);
    expect(new Set(reads.items.map((item) => item.action))).toEqual(
      new Set(["CLINICAL_RECORD_VIEWED"]),
    );

    const writesOn10 = await listAuditLogs(site.clinic.scope, site.admin, {
      category: "write",
      actorId: site.doctorId,
      fromDate: "2026-12-10",
      toDate: "2026-12-10",
    });
    expect(writesOn10.items.map((item) => item.action)).toEqual(["CLINICAL_RECORD_SIGNED"]);

    const on11 = await listAuditLogs(site.clinic.scope, site.admin, {
      actorId: site.doctorId,
      fromDate: "2026-12-11",
      toDate: "2026-12-11",
    });
    expect(on11.total).toBe(1);
    const from12 = await listAuditLogs(site.clinic.scope, site.admin, {
      actorId: site.doctorId,
      fromDate: "2026-12-12",
    });
    expect(from12.total).toBe(0);
  });

  it("refuses a period that ends before it starts", async () => {
    await expect(
      listAuditLogs(site.clinic.scope, site.admin, {
        fromDate: "2026-12-11",
        toDate: "2026-12-10",
      }),
    ).rejects.toThrow();
  });

  it("exports every matching event ungrouped, labelled in pt-BR, without clinical content", async () => {
    const { csv, eventCount } = await exportAuditLogsCsv(
      site.clinic.scope,
      site.admin,
      { actorId: site.doctorId },
      CLIENT_META,
    );

    const lines = csvLines(csv);
    expect(eventCount).toBe(12);
    expect(lines).toHaveLength(1 + 12);
    expect(lines[0]).toBe(
      "Data e hora;Usuário;E-mail;Perfil;Tipo;Atividade;Código da atividade;Área;ID do recurso;ID do paciente;Origem;Navegador;ID do evento",
    );
    expect(lines.filter((line) => line.includes(";Prontuário médico acessado;"))).toHaveLength(11);
    expect(lines.filter((line) => line.includes(";CLINICAL_RECORD_SIGNED;"))).toHaveLength(1);
    expect(lines[1]).toContain("11/12/2026 23:30:00");
    expect(csv).not.toContain("cefaleia");
  });

  it("records the export itself, with the number of events, after reading them", async () => {
    const before = await listAuditLogs(site.clinic.scope, site.admin, {
      actorId: site.admin.userId,
      action: "REPORT_EXPORTED",
    });

    const { eventCount } = await exportAuditLogsCsv(
      site.clinic.scope,
      site.admin,
      { actorId: site.doctorId, category: "write" },
      CLIENT_META,
    );

    expect(eventCount).toBe(1);
    const after = await databases.owner
      .select({ metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(
        and(eq(auditLogs.actorId, site.admin.userId), eq(auditLogs.action, "REPORT_EXPORTED")),
      );
    expect(after).toHaveLength(before.total + 1);
    expect(after.map((row) => row.metadata)).toContainEqual(
      expect.objectContaining({ reportType: "AUDIT_LOG", format: "csv", eventCount: 1 }),
    );
  });

  it("serves two simultaneous exports, each complete and each recorded", async () => {
    const results = await Promise.allSettled([
      exportAuditLogsCsv(site.clinic.scope, site.admin, { actorId: site.doctorId }, CLIENT_META),
      exportAuditLogsCsv(site.clinic.scope, site.admin, { actorId: site.doctorId }, CLIENT_META),
    ]);

    expect(results.map((result) => result.status)).toEqual(["fulfilled", "fulfilled"]);
    for (const result of results) {
      if (result.status === "fulfilled") {
        expect(csvLines(result.value.csv)).toHaveLength(1 + 12);
      }
    }
  });

  it("serves an export racing a new event: the file holds the events it counted", async () => {
    const [exported] = await Promise.all([
      exportAuditLogsCsv(
        site.clinic.scope,
        site.admin,
        { actorId: site.admin.userId },
        CLIENT_META,
      ),
      site.clinic.scope.run((tx) =>
        recordAuditEvent(tx, {
          actorId: site.admin.userId,
          action: "USER_UPDATED",
          resourceType: "users",
        }),
      ),
    ]);

    expect(csvLines(exported.csv)).toHaveLength(1 + exported.eventCount);
  });

  it("refuses, with nothing cut, a file larger than the limit, and refuses anyone but ADMIN", async () => {
    await expect(
      exportAuditLogsCsv(site.clinic.scope, site.admin, { actorId: site.doctorId }, CLIENT_META, {
        maxRows: 5,
      }),
    ).rejects.toBeInstanceOf(AuditExportTooLargeError);

    const doctor = actorWith(site.doctorId, ["DOCTOR"]);
    await expect(
      exportAuditLogsCsv(site.clinic.scope, doctor, {}, CLIENT_META),
    ).rejects.toMatchObject({ statusCode: 403 });
  });
});
