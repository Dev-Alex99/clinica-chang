import { readFile } from "node:fs/promises";
import path from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(__dirname, "..");
const eslint = new ESLint({ cwd: repoRoot });
const RULE = "clinica/no-raw-db-import";

async function findings(relativePath: string, code: string): Promise<number> {
  const [result] = await eslint.lintText(code, { filePath: path.join(repoRoot, relativePath) });
  return (result?.messages ?? []).filter((message) => message.ruleId === RULE).length;
}

/** A platform module (health) that holds an allowance for the platform handle. */
const legacyImporter = "src/app/api/auth/logout/route.ts";
const newModule = "src/lib/patients/patient-notes.ts";

describe("raw database handle ratchet", () => {
  it.each([
    [
      "getPlatformDb from the alias",
      'import { getPlatformDb } from "@/db";\nexport const db = getPlatformDb();\n',
    ],
    [
      "a namespace import",
      'import * as database from "@/db";\nexport const db = database.getPlatformDb();\n',
    ],
    ["a re-export", 'export { getPlatformDb } from "@/db";\n'],
    ["a dynamic import", 'export const load = () => import("@/db");\n'],
  ])("rejects %s in a file outside the exception list", async (_label, code) => {
    expect(await findings(newModule, code)).toBeGreaterThan(0);
  });

  it("rejects a relative import of the database module", async () => {
    const code = 'import { getPlatformDb } from "../../db";\nexport const db = getPlatformDb();\n';

    expect(await findings("src/lib/patients/patient-notes.ts", code)).toBe(1);
  });

  it("allows types, the tenant scope and the lifecycle helper", async () => {
    const code = [
      'import type { AppDatabase } from "@/db";',
      'import { closeDbPool } from "@/db";',
      'import { createTenantScope } from "@/db/tenant-scope";',
      "export type Db = AppDatabase;",
      "export { closeDbPool, createTenantScope };",
      "",
    ].join("\n");

    expect(await findings(newModule, code)).toBe(0);
  });

  it("lets the database module itself build the scope on the raw handle", async () => {
    const source = await readFile(path.join(repoRoot, "src/db/tenant-scope.ts"), "utf8");

    expect(await findings("src/db/tenant-scope.ts", source)).toBe(0);
  });

  it("accepts a file on the exception list as it is", async () => {
    const source = await readFile(path.join(repoRoot, legacyImporter), "utf8");

    expect(await findings(legacyImporter, source)).toBe(0);
  });

  it("fails when a file on the exception list adds another raw handle import", async () => {
    const source = await readFile(path.join(repoRoot, legacyImporter), "utf8");

    expect(
      await findings(legacyImporter, `${source}\nexport { getPlatformDb as again } from "@/db";\n`),
    ).toBeGreaterThan(0);
  });

  it("asks for the list to shrink when a file on it stops importing the raw handle", async () => {
    expect(await findings(legacyImporter, "export {};\n")).toBe(1);
  });

  it("lets tests and test helpers use the platform handle", async () => {
    const code = 'import { getPlatformDb } from "@/db";\nexport const db = getPlatformDb();\n';

    expect(await findings("src/lib/patients/patient-notes.test.ts", code)).toBe(0);
    expect(await findings("src/test/patient-fixtures.ts", code)).toBe(0);
    expect(await findings("src/db/__tests__/probe.integration.test.ts", code)).toBe(0);
  });

  it("no longer knows the removed getDb handle", async () => {
    const source = await readFile(path.join(repoRoot, "src/db/index.ts"), "utf8");

    expect(source).not.toMatch(/\bgetDb\b/);
  });
});
