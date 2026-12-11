import { randomBytes } from "node:crypto";
import { Client } from "pg";
import { afterAll, describe, expect, inject, it } from "vitest";
import { isDisposableDatabaseUrl } from "@/db/disposable-database";
import {
  prepareTestDatabase,
  recreateTestDatabase,
  resolveTestDatabaseUrl,
  type TestDatabaseContext,
} from "./test-database";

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

describe("resolveTestDatabaseUrl", () => {
  it("keeps the main checkout on the DATABASE_URL_TEST of its .env", () => {
    const url = resolveTestDatabaseUrl({
      processEnv: {},
      worktreeRoot: MAIN_ROOT,
      mainWorktreeRoot: MAIN_ROOT,
      worktreeEnvFile: MAIN_ENV,
      mainEnvFile: MAIN_ENV,
    });

    expect(url).toBe(MAIN_ENV.DATABASE_URL_TEST);
  });

  it("gives a linked worktree without .env its own disposable database on the main checkout's server", () => {
    const url = resolveTestDatabaseUrl(
      linkedWorktree(`${MAIN_ROOT}/.claude/worktrees/agent-ad0c1fbc`),
    );
    const parsed = new URL(url);

    expect(databaseName(url)).toMatch(/^clinica_chang_agent_ad0c1fbc_[0-9a-f]{8}_test$/);
    expect(databaseName(url)).not.toBe("clinica_chang_test");
    expect(parsed.host).toBe("localhost:5432");
    expect(parsed.username).toBe("clinica_chang");
    expect(parsed.password).toBe("secret");
    expect(isDisposableDatabaseUrl(url)).toBe(true);
  });

  it("gives two linked worktrees different databases, even when their folders share a name", () => {
    const first = resolveTestDatabaseUrl(linkedWorktree("/work/a/feature"));
    const second = resolveTestDatabaseUrl(linkedWorktree("/work/b/feature"));
    const third = resolveTestDatabaseUrl(linkedWorktree("/work/a/other"));

    expect(new Set([databaseName(first), databaseName(second), databaseName(third)]).size).toBe(3);
  });

  it("is stable for the same worktree across runs", () => {
    const root = `${MAIN_ROOT}/.claude/worktrees/agent-x`;

    expect(resolveTestDatabaseUrl(linkedWorktree(root))).toBe(
      resolveTestDatabaseUrl(linkedWorktree(root)),
    );
  });

  it("produces a valid Postgres identifier for long or unusual folder names", () => {
    const url = resolveTestDatabaseUrl(
      linkedWorktree(
        "/tmp/Ünïcode Folder With Spaces-and-a-really-really-really-long-name-indeed-yes",
      ),
    );
    const name = databaseName(url);

    expect(name).toMatch(/^clinica_chang_[a-z0-9_]+_test$/);
    expect(name.length).toBeLessThanOrEqual(63);
    expect(isDisposableDatabaseUrl(url)).toBe(true);
  });

  it("drops accents from the worktree folder name instead of splitting words", () => {
    const url = resolveTestDatabaseUrl(linkedWorktree("/work/revisão-ação"));

    expect(databaseName(url)).toMatch(/^clinica_chang_revisao_acao_[0-9a-f]{8}_test$/);
  });

  it("respects an explicit DATABASE_URL_TEST in the process environment as-is (CI)", () => {
    const ciUrl = "postgresql://clinica_chang:ci@localhost:5432/clinica_chang_test";
    const url = resolveTestDatabaseUrl(
      linkedWorktree("/home/runner/work/clinica-chang", {
        processEnv: { DATABASE_URL_TEST: ciUrl },
      }),
    );

    expect(url).toBe(ciUrl);
  });

  it("respects a DATABASE_URL_TEST in the worktree's own .env as-is", () => {
    const ownUrl = "postgresql://clinica_chang:secret@localhost:5432/my_scratch_test";
    const url = resolveTestDatabaseUrl(
      linkedWorktree("/work/a/feature", { worktreeEnvFile: { DATABASE_URL_TEST: ownUrl } }),
    );

    expect(url).toBe(ownUrl);
  });

  it("derives the worktree database from DATABASE_URL in the process environment when no .env exists", () => {
    const url = resolveTestDatabaseUrl(
      linkedWorktree("/work/a/feature", {
        mainEnvFile: {},
        processEnv: { DATABASE_URL: "postgresql://me:pw@127.0.0.1:5433/clinica_chang_dev" },
      }),
    );

    expect(new URL(url).host).toBe("127.0.0.1:5433");
    expect(databaseName(url)).toMatch(/^clinica_chang_feature_[0-9a-f]{8}_test$/);
  });

  it("fails with a clear message when no database server is configured anywhere", () => {
    expect(() =>
      resolveTestDatabaseUrl(linkedWorktree("/work/a/feature", { mainEnvFile: {} })),
    ).toThrow(/DATABASE_URL/);
  });
});

describe("isDisposableDatabaseUrl", () => {
  it.each([
    "postgresql://u:p@localhost:5432/clinica_chang_test",
    "postgresql://u:p@127.0.0.1:5433/clinica_chang_dev",
    "postgresql://u:p@[::1]:5432/clinica_chang_test",
    "postgresql://u:p@localhost/clinica_chang_test?host=/var/run/postgresql",
  ])("accepts the local disposable database %s", (url) => {
    expect(isDisposableDatabaseUrl(url)).toBe(true);
  });

  it.each([
    ["a remote host", "postgresql://u:p@db.example.com:5432/clinica_chang_test"],
    [
      "a ?host= override pointing at a remote server",
      "postgresql://u:p@localhost:5432/clinica_chang_test?host=db.prod.example.com&port=6543",
    ],
    ["an empty host (pg falls back to PGHOST)", "postgresql://u:p@/clinica_chang_test"],
    ["a database not named *_test or *_dev", "postgresql://u:p@localhost:5432/clinica_chang"],
  ])("refuses %s", (_label, url) => {
    expect(isDisposableDatabaseUrl(url)).toBe(false);
  });
});

describe("prepareTestDatabase", () => {
  it("refuses a local URL whose ?host= parameter sends pg to a remote server", async () => {
    await expect(
      prepareTestDatabase(
        "postgresql://clinica_chang:secret@localhost:5432/clinica_chang_test?host=db.prod.example.com&port=6543",
      ),
    ).rejects.toThrow(/Refusing to run tests/);
  });

  it("refuses a remote database", async () => {
    await expect(
      prepareTestDatabase(
        "postgresql://clinica_chang:secret@db.example.com:5432/clinica_chang_test",
      ),
    ).rejects.toThrow(/Refusing to run tests/);
  });

  it("refuses a local database that is not named *_test or *_dev", async () => {
    await expect(
      prepareTestDatabase("postgresql://clinica_chang:secret@localhost:5432/clinica_chang"),
    ).rejects.toThrow(/Refusing to run tests/);
  });
});

describe("prepareTestDatabase against the real server", () => {
  const raceUrl = new URL(inject("testDatabaseUrl"));
  raceUrl.pathname = `/clinica_chang_race_${randomBytes(4).toString("hex")}_test`;

  async function onMaintenanceDatabase(statement: string): Promise<unknown[]> {
    const maintenance = new URL(raceUrl);
    maintenance.pathname = "/postgres";
    const client = new Client({ connectionString: maintenance.toString() });
    await client.connect();
    try {
      return (await client.query(statement)).rows;
    } finally {
      await client.end();
    }
  }

  afterAll(async () => {
    await onMaintenanceDatabase(
      `DROP DATABASE IF EXISTS "${raceUrl.pathname.slice(1)}" WITH (FORCE)`,
    );
  });

  it("lets concurrent runs (e.g. `pnpm test` next to `pnpm test:watch`) prepare a fresh database", async () => {
    const results = await Promise.allSettled(
      Array.from({ length: 4 }, () => prepareTestDatabase(raceUrl.toString())),
    );

    expect(results.map((result) => result.status)).toEqual([
      "fulfilled",
      "fulfilled",
      "fulfilled",
      "fulfilled",
    ]);
    const rows = await onMaintenanceDatabase(
      `SELECT 1 FROM pg_database WHERE datname = '${raceUrl.pathname.slice(1)}'`,
    );
    expect(rows).toHaveLength(1);
  });
});

describe("recreateTestDatabase", () => {
  it("refuses to drop a remote database", async () => {
    await expect(
      recreateTestDatabase(
        "postgresql://clinica_chang:secret@db.example.com:5432/clinica_chang_e2e_test",
      ),
    ).rejects.toThrow(/Refusing to drop/);
  });

  it.each([
    ["the development database", "clinica_chang_dev"],
    ["the shared test database", "clinica_chang_test"],
    ["a worktree test database", "clinica_chang_agent_x_0123abcd_test"],
    ["a database without a disposable suffix", "clinica_chang"],
  ])("refuses to drop %s: only *_e2e_test databases are recreated", async (_label, name) => {
    await expect(
      recreateTestDatabase(`postgresql://clinica_chang:secret@localhost:1/${name}`),
    ).rejects.toThrow(/Refusing to drop/);
  });
});
