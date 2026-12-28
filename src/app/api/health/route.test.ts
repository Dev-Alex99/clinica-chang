import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, inject, it, vi } from "vitest";
import { z } from "zod";
import { OWNER_ROLE } from "@/test/database-owner";
import { withSessionRole } from "@/test/database-roles";

/**
 * The public answer names no database role: anyone can call it, and the role is the server's detail.
 * Of the backup it says only its state and age: size, times and the off-site setting are for ADMIN.
 */
const healthBodySchema = z.object({
  status: z.string(),
  database: z.object({ rlsEnforced: z.boolean() }).strict(),
  backup: z
    .object({
      status: z.enum(["ok", "stale", "failed", "unknown"]),
      lastSuccessAgeHours: z.number().int().nullable(),
    })
    .strict(),
  storage: z
    .object({
      status: z.enum(["ok", "low", "critical", "unknown"]),
      freeBytes: z.number().int().nonnegative().nullable(),
      totalBytes: z.number().int().nonnegative().nullable(),
    })
    .strict(),
});
type HealthBody = z.infer<typeof healthBodySchema>;

async function checkHealth(databaseUrl: string): Promise<{ status: number; body: HealthBody }> {
  vi.resetModules();
  vi.stubEnv("DATABASE_URL", databaseUrl);
  const { GET } = await import("@/app/api/health/route");
  const { closeDbPool } = await import("@/db");
  try {
    const response = await GET();
    const body = healthBodySchema.parse(await response.json());
    return { status: response.status, body };
  } finally {
    await closeDbPool();
  }
}

describe("GET /api/health reports whether Row-Level Security binds the database role", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("answers ok when Row-Level Security binds the application role", async () => {
    const { status, body } = await checkHealth(
      withSessionRole(inject("testDatabaseUrl"), "clinica_chang_app"),
    );

    expect(status).toBe(200);
    expect(body.status).toBe("ok");
    expect(body.database).toEqual({ rlsEnforced: true });
  });

  it("answers 503 when the connection bypasses Row-Level Security", async () => {
    const { status, body } = await checkHealth(
      withSessionRole(inject("testDatabaseUrl"), OWNER_ROLE),
    );

    expect(status).toBe(503);
    expect(body.status).toBe("unavailable");
    expect(body.database).toEqual({ rlsEnforced: false });
  });

  it("answers 503 on the schema owner's connection", async () => {
    const { status, body } = await checkHealth(inject("testDatabaseUrl"));

    expect(status).toBe(503);
    expect(body.database.rlsEnforced).toBe(false);
  });

  it("answers 503 when the database is unreachable", async () => {
    const unreachable = new URL(inject("testDatabaseUrl"));
    unreachable.hostname = "127.0.0.1";
    unreachable.port = "1";

    const { status, body } = await checkHealth(unreachable.toString());

    expect(status).toBe(503);
    expect(body.database).toEqual({ rlsEnforced: false });
  });
});

describe("GET /api/health reports how old the last good backup is", () => {
  let statusDir = "";

  beforeEach(async () => {
    statusDir = await mkdtemp(join(tmpdir(), "backup-status-"));
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(statusDir, { recursive: true, force: true });
  });

  async function checkWithStatus(content: string | null) {
    const file = join(statusDir, "status.json");
    if (content !== null) {
      await writeFile(file, content);
    }
    vi.stubEnv("BACKUP_STATUS_FILE", file);
    return checkHealth(withSessionRole(inject("testDatabaseUrl"), "clinica_chang_app"));
  }

  function hoursAgo(hours: number): string {
    return new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
  }

  function sidecarStatus(fields: {
    lastRunAt: string;
    lastRunOk: boolean;
    lastSuccessAt: string | null;
  }): string {
    return JSON.stringify({ ...fields, lastSuccessBytes: 535000, remoteEnabled: false });
  }

  it("answers only the state and whole hours of a recent good copy", async () => {
    const at = hoursAgo(3.5);
    const { status, body } = await checkWithStatus(
      sidecarStatus({ lastRunAt: at, lastRunOk: true, lastSuccessAt: at }),
    );

    expect(status).toBe(200);
    expect(body.backup).toEqual({ status: "ok", lastSuccessAgeHours: 3 });
  });

  it("reports a copy older than 26 hours as stale and stays 200, so the container keeps running", async () => {
    const at = hoursAgo(30.2);
    const { status, body } = await checkWithStatus(
      sidecarStatus({ lastRunAt: at, lastRunOk: true, lastSuccessAt: at }),
    );

    expect(status).toBe(200);
    expect(body.status).toBe("ok");
    expect(body.backup).toEqual({ status: "stale", lastSuccessAgeHours: 30 });
  });

  it("reports a failed last run and stays 200", async () => {
    const { status, body } = await checkWithStatus(
      sidecarStatus({ lastRunAt: hoursAgo(1), lastRunOk: false, lastSuccessAt: hoursAgo(25.2) }),
    );

    expect(status).toBe(200);
    expect(body.backup).toEqual({ status: "failed", lastSuccessAgeHours: 25 });
  });

  it("reports unknown when the sidecar wrote no status", async () => {
    const { status, body } = await checkWithStatus(null);

    expect(status).toBe(200);
    expect(body.backup).toEqual({ status: "unknown", lastSuccessAgeHours: null });
  });

  it("reports unknown when the status file is not the sidecar's format", async () => {
    const { status, body } = await checkWithStatus("{not json");

    expect(status).toBe(200);
    expect(body.backup).toEqual({ status: "unknown", lastSuccessAgeHours: null });
  });
});

describe("GET /api/health reports free disk space of the data volume", () => {
  let storageDir = "";

  beforeEach(async () => {
    storageDir = await mkdtemp(join(tmpdir(), "health-storage-"));
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(storageDir, { recursive: true, force: true });
  });

  it("reports freeBytes and totalBytes for the configured storage volume without exposing its path", async () => {
    vi.stubEnv("ATTACHMENT_STORAGE_DIR", storageDir);
    const { status, body } = await checkHealth(
      withSessionRole(inject("testDatabaseUrl"), "clinica_chang_app"),
    );

    expect(status).toBe(200);
    expect(["ok", "low", "critical"]).toContain(body.storage.status);
    expect(body.storage.freeBytes).toBeGreaterThanOrEqual(0);
    expect(body.storage.totalBytes).toBeGreaterThan(0);
    expect(JSON.stringify(body)).not.toContain(storageDir);
  });
});
