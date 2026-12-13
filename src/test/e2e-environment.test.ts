import { Pool } from "pg";
import { describe, expect, inject, it } from "vitest";
import { isDisposableDatabaseUrl } from "@/db/disposable-database";
import { appRoleDatabaseUrl, resolveE2eEnvironment } from "./e2e-environment";
import { resolveTestDatabaseUrl, type TestDatabaseContext } from "./test-database";

const MAIN_ROOT = "/home/dev/clinica-chang";
const MAIN_ENV = {
  DATABASE_URL: "postgresql://clinica_chang:secret@localhost:5432/clinica_chang_dev",
  DATABASE_URL_TEST: "postgresql://clinica_chang:secret@localhost:5432/clinica_chang_test",
};

function linkedWorktree(
  root: string,
  overrides: Partial<TestDatabaseContext> = {},
): TestDatabaseContext {
  return {
    processEnv: {},
    worktreeRoot: root,
    mainWorktreeRoot: MAIN_ROOT,
    worktreeEnvFile: {},
    mainEnvFile: MAIN_ENV,
    ...overrides,
  };
}

function databaseName(url: string): string {
  return new URL(url).pathname.slice(1);
}

describe("resolveE2eEnvironment", () => {
  it("gives the E2E run its own disposable database next to the worktree's test database", () => {
    const context = linkedWorktree(`${MAIN_ROOT}/.claude/worktrees/agent-ad0c1fbc`);
    const { databaseUrl } = resolveE2eEnvironment(context);
    const testName = databaseName(resolveTestDatabaseUrl(context));

    expect(databaseName(databaseUrl)).toMatch(
      /^clinica_chang_agent_ad0c1fbc_[0-9a-f]{8}_e2e_test$/,
    );
    expect(databaseName(databaseUrl)).not.toBe(testName);
    expect(new URL(databaseUrl).host).toBe("localhost:5432");
    expect(isDisposableDatabaseUrl(databaseUrl)).toBe(true);
  });

  it("uses clinica_chang_e2e_test in the main checkout", () => {
    const { databaseUrl } = resolveE2eEnvironment({
      processEnv: {},
      worktreeRoot: MAIN_ROOT,
      mainWorktreeRoot: MAIN_ROOT,
      worktreeEnvFile: MAIN_ENV,
      mainEnvFile: MAIN_ENV,
    });

    expect(databaseName(databaseUrl)).toBe("clinica_chang_e2e_test");
  });

  it("derives the E2E database from an explicit DATABASE_URL_TEST (CI) instead of reusing it", () => {
    const ciUrl = "postgresql://clinica_chang:ci@localhost:5432/clinica_chang_test";
    const { databaseUrl } = resolveE2eEnvironment(
      linkedWorktree("/home/runner/work/clinica-chang", {
        processEnv: { DATABASE_URL_TEST: ciUrl },
      }),
    );

    expect(databaseUrl).toBe("postgresql://clinica_chang:ci@localhost:5432/clinica_chang_e2e_test");
  });

  it("keeps the database name a valid Postgres identifier for long folder names", () => {
    const { databaseUrl } = resolveE2eEnvironment(
      linkedWorktree(
        "/tmp/Ünïcode Folder With Spaces-and-a-really-really-really-long-name-indeed-yes",
      ),
    );

    expect(databaseName(databaseUrl).length).toBeLessThanOrEqual(63);
    expect(isDisposableDatabaseUrl(databaseUrl)).toBe(true);
  });

  it("gives each worktree a stable app port outside the default dev port", () => {
    const first = resolveE2eEnvironment(linkedWorktree("/work/a/feature"));
    const again = resolveE2eEnvironment(linkedWorktree("/work/a/feature"));
    const other = resolveE2eEnvironment(linkedWorktree("/work/b/feature"));

    expect(first.port).toBe(again.port);
    expect(first.port).not.toBe(other.port);
    expect(first.port).toBeGreaterThanOrEqual(3100);
    expect(first.port).toBeLessThan(4000);
    expect(first.baseUrl).toBe(`http://localhost:${first.port}`);
  });

  it("respects an explicit E2E_PORT", () => {
    const { port, baseUrl } = resolveE2eEnvironment(
      linkedWorktree("/work/a/feature", { processEnv: { E2E_PORT: "4555" } }),
    );

    expect(port).toBe(4555);
    expect(baseUrl).toBe("http://localhost:4555");
  });

  it("serves the app on the same E2E database through the application role", () => {
    const { databaseUrl, appDatabaseUrl } = resolveE2eEnvironment(
      linkedWorktree("/work/a/feature"),
    );

    expect(appDatabaseUrl).toBe(appRoleDatabaseUrl(databaseUrl));
    expect(databaseName(appDatabaseUrl)).toBe(databaseName(databaseUrl));
  });

  it("rejects an E2E_PORT that is not a TCP port", () => {
    expect(() =>
      resolveE2eEnvironment(
        linkedWorktree("/work/a/feature", { processEnv: { E2E_PORT: "http" } }),
      ),
    ).toThrow(/E2E_PORT/);
  });

  it("sends the server log to E2E_SERVER_LOG, resolved against the worktree, only when set", () => {
    const worktree = "/work/a/feature";
    expect(resolveE2eEnvironment(linkedWorktree(worktree)).serverLogPath).toBeNull();
    expect(
      resolveE2eEnvironment(
        linkedWorktree(worktree, { processEnv: { E2E_SERVER_LOG: "logs/server.log" } }),
      ).serverLogPath,
    ).toBe("/work/a/feature/logs/server.log");
    expect(
      resolveE2eEnvironment(
        linkedWorktree(worktree, { processEnv: { E2E_SERVER_LOG: "/tmp/e2e-server.log" } }),
      ).serverLogPath,
    ).toBe("/tmp/e2e-server.log");
  });
});

describe("appRoleDatabaseUrl", () => {
  it("connects as clinica_chang_app, like production, so Row-Level Security applies to the app", async () => {
    const pool = new Pool({
      connectionString: appRoleDatabaseUrl(inject("testDatabaseUrl")),
      max: 1,
    });
    try {
      const { rows } = await pool.query<{ role: string; patients: number }>(
        "SELECT current_user AS role, (SELECT count(*)::int FROM patients) AS patients",
      );
      // Without a clinic in the transaction, strict RLS hides every clinic row.
      expect(rows).toEqual([{ role: "clinica_chang_app", patients: 0 }]);
    } finally {
      await pool.end();
    }
  });
});
