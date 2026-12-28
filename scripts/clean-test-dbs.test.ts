import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { toDdlDatabaseUrl } from "@/test/ddl-lane";
import { resolveE2eEnvironment } from "@/test/e2e-environment";
import { resolveTestDatabaseUrl } from "@/test/test-database";
import {
  assertSafeToDrop,
  classifyDatabases,
  cleanTestDatabases,
  formatSafeTarget,
  isLocalDisposableServerUrl,
  isWorktreeTestDatabaseName,
  parseCliArgs,
  parseWorktreeListPorcelain,
  PROTECTED_MAIN_DATABASES,
  resolveServerUrl,
  worktreeDatabaseNames,
  type QueryClient,
} from "./clean-test-dbs.mjs";

const scriptPath = path.resolve(__dirname, "clean-test-dbs.mjs");
const LOCAL_SERVER_URL = "postgresql://clinica_chang:secret@localhost:5432/clinica_chang_test";

interface RecordedQuery {
  text: string;
  values: readonly unknown[] | undefined;
}

function createFakeClient(config: {
  databases: readonly string[];
  connectionsByDb?: Readonly<Record<string, ReadonlyArray<{ pid: number; state: string | null }>>>;
  failDropWithCode?: Readonly<Record<string, string>>;
}): { client: QueryClient; queries: RecordedQuery[] } {
  const queries: RecordedQuery[] = [];
  const client: QueryClient = {
    async query(text, values) {
      queries.push({ text, values });
      if (text.includes("FROM pg_database")) {
        return { rows: config.databases.map((datname) => ({ datname })) };
      }
      if (text.includes("SELECT pid, state") && text.includes("pg_stat_activity")) {
        const dbName = String(values?.[0] ?? "");
        return { rows: config.connectionsByDb?.[dbName] ?? [] };
      }
      if (text.includes("pg_terminate_backend")) {
        return { rows: [] };
      }
      const dropMatch = /^DROP DATABASE IF EXISTS "([^"]+)"/.exec(text);
      if (dropMatch !== null) {
        const dbName = dropMatch[1] ?? "";
        const code = config.failDropWithCode?.[dbName];
        if (code !== undefined) {
          const error = Object.assign(new Error(`database "${dbName}" is being accessed`), {
            code,
          });
          throw error;
        }
        return { rows: [] };
      }
      throw new Error(`Unexpected SQL in fake client: ${text}`);
    },
  };
  return { client, queries };
}

describe("parseCliArgs", () => {
  it("defaults to dry-run mode", () => {
    expect(parseCliArgs([])).toEqual({ apply: false, force: false, help: false });
  });

  it("parses --apply, --force, and --help flags", () => {
    expect(parseCliArgs(["--apply"])).toEqual({ apply: true, force: false, help: false });
    expect(parseCliArgs(["--apply", "--force"])).toEqual({ apply: true, force: true, help: false });
    expect(parseCliArgs(["--help"])).toEqual({ apply: false, force: false, help: true });
    expect(parseCliArgs(["-h"])).toEqual({ apply: false, force: false, help: true });
  });

  it("refuses --force without --apply and refuses unknown flags", () => {
    expect(() => parseCliArgs(["--force"])).toThrow(/--force requires --apply/);
    expect(() => parseCliArgs(["--unknown"])).toThrow(/Unknown option/);
  });
});

describe("local-only server guard", () => {
  it.each([
    "postgresql://u:p@localhost:5432/clinica_chang_test",
    "postgresql://u:p@127.0.0.1:5433/clinica_chang_dev",
    "postgresql://u:p@[::1]:5432/clinica_chang_test",
    "postgresql://u:p@localhost/clinica_chang_test?host=/var/run/postgresql",
  ])("accepts local disposable server URL %s", (url) => {
    expect(isLocalDisposableServerUrl(url)).toBe(true);
  });

  it.each([
    ["remote host", "postgresql://u:p@db.example.com:5432/clinica_chang_test"],
    [
      "remote ?host= override on localhost",
      "postgresql://u:p@localhost:5432/clinica_chang_test?host=db.prod.example.com&port=6543",
    ],
    ["empty host (PGHOST fallback)", "postgresql://u:p@/clinica_chang_test"],
    ["non-disposable database name", "postgresql://u:p@localhost:5432/clinica_chang"],
    ["maintenance database name", "postgresql://u:p@localhost:5432/postgres"],
  ])("refuses %s", (_label, url) => {
    expect(isLocalDisposableServerUrl(url)).toBe(false);
  });

  it("formats target without leaking credentials", () => {
    expect(formatSafeTarget(LOCAL_SERVER_URL)).toBe("localhost:5432");
    expect(
      formatSafeTarget(
        "postgresql://user:supersecret@localhost/clinica_chang_test?host=/var/run/postgresql",
      ),
    ).toBe("/var/run/postgresql");
  });
});

describe("resolveServerUrl", () => {
  it("prefers process DATABASE_URL_TEST, then worktree .env, then main checkout .env", () => {
    const mainEnvFile = {
      DATABASE_URL: "postgresql://u:p@localhost:5432/clinica_chang_dev",
      DATABASE_URL_TEST: "postgresql://u:p@localhost:5432/clinica_chang_test",
    };

    expect(
      resolveServerUrl({
        processEnv: {},
        worktreeEnvFile: {},
        mainEnvFile,
      }),
    ).toBe(mainEnvFile.DATABASE_URL_TEST);

    expect(
      resolveServerUrl({
        processEnv: { DATABASE_URL_TEST: "postgresql://u:p@127.0.0.1:5433/clinica_chang_test" },
        worktreeEnvFile: {},
        mainEnvFile,
      }),
    ).toBe("postgresql://u:p@127.0.0.1:5433/clinica_chang_test");
  });

  it("throws when no server URL is configured", () => {
    expect(() =>
      resolveServerUrl({ processEnv: {}, worktreeEnvFile: {}, mainEnvFile: {} }),
    ).toThrow(/DATABASE_URL/);
  });
});

describe("worktree hash matching and porcelain parsing", () => {
  it("matches the exact database names generated by src/test/* helpers", () => {
    const mainRoot = "/home/dev/clinica-chang";
    const mainEnv = {
      DATABASE_URL: "postgresql://clinica_chang:secret@localhost:5432/clinica_chang_dev",
      DATABASE_URL_TEST: LOCAL_SERVER_URL,
    };

    const worktreeRoots = [
      `${mainRoot}/.claude/worktrees/agent-ad0c1fbc`,
      "/work/a/feature",
      "/work/b/feature",
      "/work/revisão-ação",
      "/tmp/Ünïcode Folder With Spaces-and-a-really-really-really-long-name-indeed-yes",
    ];

    for (const root of worktreeRoots) {
      const context = {
        processEnv: {},
        worktreeRoot: root,
        mainWorktreeRoot: mainRoot,
        worktreeEnvFile: {},
        mainEnvFile: mainEnv,
      };
      const expectedTest = new URL(resolveTestDatabaseUrl(context)).pathname.slice(1);
      const expectedE2e = new URL(resolveE2eEnvironment(context).databaseUrl).pathname.slice(1);
      const expectedDdl = new URL(toDdlDatabaseUrl(resolveTestDatabaseUrl(context))).pathname.slice(
        1,
      );

      expect(worktreeDatabaseNames(root)).toEqual([expectedTest, expectedE2e, expectedDdl]);
    }
  });

  it("parses git worktree list --porcelain output", () => {
    const porcelain = [
      "worktree /home/dev/clinica-chang",
      "HEAD bf9c4ba9ab9ccc85af549ff1372c66bf2005b2d2",
      "branch refs/heads/develop",
      "",
      "worktree /home/dev/worktrees/feature one",
      "HEAD 1234567890abcdef1234567890abcdef12345678",
      "detached",
      "",
    ].join("\n");

    expect(parseWorktreeListPorcelain(porcelain)).toEqual([
      path.resolve("/home/dev/clinica-chang"),
      path.resolve("/home/dev/worktrees/feature one"),
    ]);
  });
});

describe("protected DB guard and classification", () => {
  it("never classifies main checkout or *_dev databases as worktree test DBs", () => {
    expect(isWorktreeTestDatabaseName("clinica_chang_test")).toBe(false);
    expect(isWorktreeTestDatabaseName("clinica_chang_e2e_test")).toBe(false);
    expect(isWorktreeTestDatabaseName("clinica_chang_ddl_test")).toBe(false);
    expect(isWorktreeTestDatabaseName("clinica_chang_dev")).toBe(false);
    expect(isWorktreeTestDatabaseName("clinica_chang_feature_1234abcd_dev")).toBe(false);
    expect(isWorktreeTestDatabaseName("clinica_chang")).toBe(false);
    expect(isWorktreeTestDatabaseName("postgres")).toBe(false);
    expect(isWorktreeTestDatabaseName("other_app_1234abcd_test")).toBe(false);

    expect(isWorktreeTestDatabaseName("clinica_chang_agent_1234abcd_test")).toBe(true);
    expect(isWorktreeTestDatabaseName("clinica_chang_agent_1234abcd_e2e_test")).toBe(true);
    expect(isWorktreeTestDatabaseName("clinica_chang_agent_1234abcd_ddl_test")).toBe(true);
  });

  it("skips main checkout DBs, *_dev, and active worktree DBs, while flagging only removed worktree DBs", () => {
    const mainWorktree = "/home/dev/clinica-chang";
    const activeWorktree = "/home/dev/worktrees/active-agent";
    const removedWorktree = "/home/dev/worktrees/removed-agent";

    const [activeTest, activeE2e, activeDdl] = worktreeDatabaseNames(activeWorktree);
    const [orphanTest, orphanE2e, orphanDdl] = worktreeDatabaseNames(removedWorktree);

    const result = classifyDatabases(
      [
        "postgres",
        "other_project_test",
        "clinica_chang",
        "clinica_chang_dev",
        "clinica_chang_test",
        "clinica_chang_e2e_test",
        "clinica_chang_ddl_test",
        activeTest,
        activeE2e,
        activeDdl,
        orphanTest,
        orphanE2e,
        orphanDdl,
      ],
      [mainWorktree, activeWorktree],
    );

    expect(result.orphans).toEqual([orphanDdl, orphanE2e, orphanTest]);
    expect(result.ignored).toEqual(["other_project_test", "postgres"]);
    expect(result.skipped.map((entry) => entry.name)).toEqual(
      [
        "clinica_chang",
        activeDdl,
        activeE2e,
        activeTest,
        "clinica_chang_ddl_test",
        "clinica_chang_dev",
        "clinica_chang_e2e_test",
        "clinica_chang_test",
      ].sort(),
    );
  });

  it("assertSafeToDrop blocks remote URLs, main DBs, *_dev, and active worktree DBs", () => {
    const protectedNames = new Set([
      ...PROTECTED_MAIN_DATABASES,
      "clinica_chang_active_1234abcd_test",
    ]);

    expect(() =>
      assertSafeToDrop(
        "clinica_chang_orphan_1234abcd_test",
        "postgresql://u:p@db.example.com:5432/clinica_chang_test",
        protectedNames,
      ),
    ).toThrow(/Refusing to drop/);

    for (const forbidden of [
      "clinica_chang_test",
      "clinica_chang_e2e_test",
      "clinica_chang_ddl_test",
      "clinica_chang_dev",
      "clinica_chang_active_1234abcd_test",
      "postgres",
      'clinica_chang_bad"; DROP TABLE x; --_test',
    ]) {
      expect(() => assertSafeToDrop(forbidden, LOCAL_SERVER_URL, protectedNames)).toThrow(
        /Refusing to drop/,
      );
    }

    expect(() =>
      assertSafeToDrop("clinica_chang_orphan_1234abcd_test", LOCAL_SERVER_URL, protectedNames),
    ).not.toThrow();
  });
});

describe("cleanTestDatabases dry-run vs --apply", () => {
  const activeWorktree = "/home/dev/worktrees/live";
  const removedWorktree = "/home/dev/worktrees/dead";
  const [activeTest] = worktreeDatabaseNames(activeWorktree);
  const [orphanTest, orphanE2e] = worktreeDatabaseNames(removedWorktree);

  it("does not drop or terminate anything in dry-run mode", async () => {
    const { client, queries } = createFakeClient({
      databases: [
        "postgres",
        "clinica_chang_dev",
        "clinica_chang_test",
        "clinica_chang_e2e_test",
        "clinica_chang_ddl_test",
        activeTest,
        orphanTest,
        orphanE2e,
      ],
    });

    const result = await cleanTestDatabases({
      client,
      serverUrl: LOCAL_SERVER_URL,
      activeWorktrees: ["/home/dev/clinica-chang", activeWorktree],
      apply: false,
      force: false,
    });

    expect(result.orphans).toEqual([orphanE2e, orphanTest]);
    expect(result.outcomes).toEqual([
      { database: orphanE2e, status: "would_drop" },
      { database: orphanTest, status: "would_drop" },
    ]);
    expect(queries.map((q) => q.text)).toEqual([
      "SELECT datname FROM pg_database WHERE NOT datistemplate ORDER BY datname",
    ]);
  });

  it("terminates idle connections and drops orphans with --apply, while refusing active connections", async () => {
    const { client, queries } = createFakeClient({
      databases: ["clinica_chang_dev", "clinica_chang_test", activeTest, orphanTest, orphanE2e],
      connectionsByDb: {
        [orphanTest]: [{ pid: 101, state: "idle" }],
        [orphanE2e]: [
          { pid: 201, state: "active" },
          { pid: 202, state: "idle" },
        ],
      },
    });

    const result = await cleanTestDatabases({
      client,
      serverUrl: LOCAL_SERVER_URL,
      activeWorktrees: ["/home/dev/clinica-chang", activeWorktree],
      apply: true,
      force: false,
    });

    expect(result.outcomes).toEqual([
      {
        database: orphanE2e,
        status: "refused_active_connections",
        activeConnections: 1,
        idleConnections: 1,
      },
      {
        database: orphanTest,
        status: "dropped",
        terminatedIdle: 1,
        forced: false,
      },
    ]);

    const sqlTexts = queries.map((q) => q.text);
    expect(sqlTexts).toContain(`DROP DATABASE IF EXISTS "${orphanTest}"`);
    expect(sqlTexts.some((sql) => sql.includes("WITH (FORCE)"))).toBe(false);
    expect(sqlTexts.some((sql) => sql.includes(orphanE2e) && sql.startsWith("DROP"))).toBe(false);
    expect(sqlTexts.some((sql) => sql.includes(activeTest) && sql.startsWith("DROP"))).toBe(false);
    expect(
      sqlTexts.some((sql) => sql.includes("clinica_chang_test") && sql.startsWith("DROP")),
    ).toBe(false);
  });

  it("handles a racing active connection (SQLSTATE 55006) without crashing", async () => {
    const { client } = createFakeClient({
      databases: [orphanTest],
      connectionsByDb: { [orphanTest]: [] },
      failDropWithCode: { [orphanTest]: "55006" },
    });

    const result = await cleanTestDatabases({
      client,
      serverUrl: LOCAL_SERVER_URL,
      activeWorktrees: ["/home/dev/clinica-chang"],
      apply: true,
      force: false,
    });

    expect(result.outcomes).toEqual([
      {
        database: orphanTest,
        status: "refused_active_connections",
        activeConnections: 1,
        idleConnections: 0,
      },
    ]);
  });

  it("force-drops active orphan databases only when --apply --force is set", async () => {
    const { client, queries } = createFakeClient({
      databases: ["clinica_chang_test", activeTest, orphanTest],
    });

    const result = await cleanTestDatabases({
      client,
      serverUrl: LOCAL_SERVER_URL,
      activeWorktrees: ["/home/dev/clinica-chang", activeWorktree],
      apply: true,
      force: true,
    });

    expect(result.outcomes).toEqual([{ database: orphanTest, status: "dropped", forced: true }]);
    expect(queries.map((q) => q.text)).toContain(
      `DROP DATABASE IF EXISTS "${orphanTest}" WITH (FORCE)`,
    );
  });

  it("refuses a non-local server URL before issuing any query", async () => {
    const { client, queries } = createFakeClient({ databases: [orphanTest] });

    await expect(
      cleanTestDatabases({
        client,
        serverUrl: "postgresql://u:p@db.prod.example.com:5432/clinica_chang_test",
        activeWorktrees: ["/home/dev/clinica-chang"],
        apply: false,
        force: false,
      }),
    ).rejects.toThrow(/Refusing to clean test databases/);
    expect(queries).toHaveLength(0);
  });
});

describe("CLI guardrails", () => {
  it("prints usage on --help and exits 0", () => {
    const run = spawnSync("node", [scriptPath, "--help"], { encoding: "utf8" });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain("pnpm db:clean-test-dbs");
  });

  it("refuses a remote DATABASE_URL_TEST without connecting", () => {
    const run = spawnSync("node", [scriptPath], {
      encoding: "utf8",
      env: {
        ...process.env,
        DATABASE_URL_TEST: "postgresql://u:p@db.example.com:5432/clinica_chang_test",
      },
    });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("Refusing to clean test databases");
  });

  it("refuses a localhost URL with a remote ?host= override", () => {
    const run = spawnSync("node", [scriptPath], {
      encoding: "utf8",
      env: {
        ...process.env,
        DATABASE_URL_TEST:
          "postgresql://u:p@localhost:5432/clinica_chang_test?host=db.prod.example.com",
      },
    });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("Refusing to clean test databases");
  });

  it("refuses --force without --apply", () => {
    const run = spawnSync("node", [scriptPath, "--force"], { encoding: "utf8" });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("--force requires --apply");
  });
});
