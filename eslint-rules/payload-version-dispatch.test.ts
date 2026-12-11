import path from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(__dirname, "..");
const eslint = new ESLint({ cwd: repoRoot });
const RULE = "clinica/payload-version-dispatch";

async function findings(relativePath: string, code: string): Promise<number> {
  const [result] = await eslint.lintText(code, { filePath: path.join(repoRoot, relativePath) });
  return (result?.messages ?? []).filter((message) => message.ruleId === RULE).length;
}

const reader = "src/lib/clinical/some-reader.ts";
const PAYLOAD = "declare const payload: { schemaVersion: number; values?: object };\n";

describe("payload version dispatch", () => {
  it.each([
    ["a `values` in check", 'export const v = "values" in payload;\n'],
    ["a version equality", "export const v = payload.schemaVersion === 1;\n"],
    ["a version inequality", "export const v = payload.schemaVersion !== 2;\n"],
    ["a reversed comparison", "export const v = 2 === payload.schemaVersion;\n"],
    ["an optional chain", "export const v = payload?.schemaVersion == 1;\n"],
  ])("rejects %s outside the versioned-payload seam", async (_label, code) => {
    expect(await findings(reader, PAYLOAD + code)).toBe(1);
  });

  it("accepts comparisons that do not pick a version, and other `in` checks", async () => {
    const code = [
      "declare const other: { schemaVersion: number };",
      "export const a = payload.schemaVersion === other.schemaVersion;",
      'export const b = "specialty" in payload;',
      "export const c = payload.schemaVersion > 0;",
      "",
    ].join("\n");

    expect(await findings(reader, PAYLOAD + code)).toBe(0);
  });

  it("leaves the seam itself and tests alone", async () => {
    const code = `${PAYLOAD}export const v = "values" in payload && payload.schemaVersion === 2;\n`;

    expect(await findings("src/lib/clinical/versioned-payload.ts", code)).toBe(0);
    expect(await findings("src/lib/clinical/copy-forward.test.ts", code)).toBe(0);
  });
});
