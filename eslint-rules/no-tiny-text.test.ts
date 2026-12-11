import { readFile } from "node:fs/promises";
import path from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(__dirname, "..");
const eslint = new ESLint({ cwd: repoRoot });
const RULE = "clinica/no-tiny-text";

async function messages(relativePath: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: path.join(repoRoot, relativePath) });
  return (result?.messages ?? [])
    .filter((message) => message.ruleId === RULE)
    .map((message) => message.message);
}

/** A legacy screen that still holds an allowance for tiny text (spec 05, D2). */
const legacyFile = "src/components/shared/status-badge.tsx";
const newFile = "src/components/ui/sample-card.tsx";

describe("minimum text size ratchet", () => {
  it.each([
    ["text-[11px] in a className", 'export const A = () => <p className="text-[11px]">x</p>;\n'],
    ["text-[10px] behind a variant", 'export const c = "sm:text-[10px] font-bold";\n'],
    ["a template literal", "export const c = (on: boolean) => `text-[9px] ${on ? 'a' : 'b'}`;\n"],
    ["a rem size under 12 px", 'export const c = "text-[0.65rem]";\n'],
  ])("rejects %s in a new file", async (_label, code) => {
    expect(await messages(newFile, code)).toHaveLength(1);
  });

  it("allows the type scale and arbitrary sizes of 12 px or more", async () => {
    const code = 'export const c = "text-xs text-sm text-[12px] text-[13px] text-[0.75rem]";\n';

    expect(await messages(newFile, code)).toEqual([]);
  });

  it("accepts a legacy file at its recorded count", async () => {
    const source = await readFile(path.join(repoRoot, legacyFile), "utf8");

    expect(await messages(legacyFile, source)).toEqual([]);
  });

  it("fails when a legacy file adds one more tiny size", async () => {
    const source = await readFile(path.join(repoRoot, legacyFile), "utf8");

    const found = await messages(legacyFile, `${source}\nexport const extra = "text-[11px]";\n`);

    expect(found.length).toBeGreaterThan(0);
    expect(found[0]).toContain("allowance");
  });

  it("asks for the allowance to shrink when a legacy file drops a tiny size", async () => {
    const found = await messages(legacyFile, "export {};\n");

    expect(found).toHaveLength(1);
    expect(found[0]).toContain("pnpm lint:ratchets");
  });
});
