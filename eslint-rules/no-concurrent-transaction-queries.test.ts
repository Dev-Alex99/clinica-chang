import path from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(__dirname, "..");
const eslint = new ESLint({ cwd: repoRoot });

const RULE = "clinica/no-concurrent-transaction-queries";
const servicePath = "src/lib/example/example-service.ts";

async function findings(code: string): Promise<number> {
  const [result] = await eslint.lintText(code, { filePath: path.join(repoRoot, servicePath) });
  return (result?.messages ?? []).filter((message) => message.ruleId === RULE).length;
}

const header = [
  'import type { AppDatabase } from "@/db";',
  'import type { DbOrTx } from "@/lib/audit/audit-service";',
  "declare function loadA(dbOrTx: DbOrTx): Promise<number>;",
  "declare function loadB(dbOrTx: DbOrTx): Promise<number>;",
  "",
].join("\n");

describe("no concurrent queries on one transaction client", () => {
  it("fails on Promise.all over the callback client of db.transaction", async () => {
    const code = [
      header,
      "export async function run(db: AppDatabase): Promise<number> {",
      "  return db.transaction(async (tx) => {",
      "    const [a, b] = await Promise.all([loadA(tx), loadB(tx)]);",
      "    return a + b;",
      "  });",
      "}",
      "",
    ].join("\n");

    expect(await findings(code)).toBe(1);
  });

  it("fails on Promise.all over a client typed DbOrTx, including member queries", async () => {
    const code = [
      header,
      "export async function run(dbOrTx: DbOrTx = {} as never): Promise<number> {",
      "  const [a, b] = await Promise.all([loadA(dbOrTx), dbOrTx.$count({} as never)]);",
      "  return a + b;",
      "}",
      "",
    ].join("\n");

    expect(await findings(code)).toBe(1);
  });

  it("fails on Promise.all over the callback client of scope.run", async () => {
    const code = [
      header,
      "declare const scope: { run<T>(fn: (tx: DbOrTx) => Promise<T>): Promise<T> };",
      "export async function run(): Promise<number> {",
      "  return scope.run(async (tx) => {",
      "    const [a, b] = await Promise.all([loadA(tx), loadB(tx)]);",
      "    return a + b;",
      "  });",
      "}",
      "",
    ].join("\n");

    expect(await findings(code)).toBe(1);
  });

  it("fails on Promise.all over a clinic transaction typed TenantTx or a PlatformTx", async () => {
    for (const typeName of ["TenantTx", "PlatformTx"]) {
      const code = [
        header,
        `type ${typeName} = DbOrTx;`,
        `export async function run(tx: ${typeName}): Promise<number> {`,
        "  const [a, b] = await Promise.all([loadA(tx), loadB(tx)]);",
        "  return a + b;",
        "}",
        "",
      ].join("\n");

      expect(await findings(code)).toBe(1);
    }
  });

  it("fails on a fan-out that maps over the transaction client", async () => {
    const code = [
      header,
      "export async function run(tx: DbOrTx, ids: readonly string[]): Promise<readonly number[]> {",
      "  return Promise.all(ids.map(() => loadA(tx)));",
      "}",
      "",
    ].join("\n");

    expect(await findings(code)).toBe(1);
  });

  it("allows sequential awaits on a transaction and Promise.all over the pool", async () => {
    const code = [
      header,
      "export async function run(db: AppDatabase): Promise<number> {",
      "  const [x, y] = await Promise.all([loadA(db), loadB(db)]);",
      "  return db.transaction(async (tx) => {",
      "    const a = await loadA(tx);",
      "    const b = await loadB(tx);",
      "    return a + b + x + y;",
      "  });",
      "}",
      "",
    ].join("\n");

    expect(await findings(code)).toBe(0);
  });

  it("allows Promise.all where only one element touches the transaction", async () => {
    const code = [
      header,
      "declare function compute(): Promise<number>;",
      "export async function run(tx: DbOrTx): Promise<number> {",
      "  const [a, b] = await Promise.all([loadA(tx), compute()]);",
      "  return a + b;",
      "}",
      "",
    ].join("\n");

    expect(await findings(code)).toBe(0);
  });
});
