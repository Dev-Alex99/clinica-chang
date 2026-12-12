import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ESLint } from "eslint";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const repoRoot = path.resolve(__dirname, "..");
const eslint = new ESLint({ cwd: repoRoot });
const RULE = "clinica/no-tiny-text";

async function messages(relativePath: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: path.join(repoRoot, relativePath) });
  return (result?.messages ?? [])
    .filter((message) => message.ruleId === RULE)
    .map((message) => message.message);
}

/**
 * A legacy screen with an allowance for one tiny text, recorded in a fixture ratchets file: the
 * real `tinyText` list is empty since spec 05/17 brought every screen to 12 px. The file must
 * exist (`ratchets.json` may only list files that do); its source comes through stdin.
 */
const legacyFile = "src/components/shared/status-badge.tsx";
const LEGACY_SOURCE = 'export const badge = "text-[10px] font-bold";\n';

/** Lints `code` at `relativePath` through the ESLint CLI with the fixture ratchets file. */
function messagesWithAllowance(ratchetsFile: string, relativePath: string, code: string): string[] {
  const run = spawnSync(
    "pnpm",
    ["exec", "eslint", "--format", "json", "--stdin", "--stdin-filename", relativePath],
    {
      cwd: repoRoot,
      input: code,
      encoding: "utf8",
      env: { ...process.env, CLINICA_RATCHETS_FILE: ratchetsFile },
    },
  );
  const results: unknown = JSON.parse(run.stdout);
  if (!Array.isArray(results)) throw new Error("Unexpected ESLint output");
  return results.flatMap(
    (result: { messages: Array<{ ruleId: string | null; message: string }> }) =>
      result.messages
        .filter((message) => message.ruleId === RULE)
        .map((message) => message.message),
  );
}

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
});

describe("minimum text size ratchet with a recorded allowance (a fixture ratchets file)", () => {
  let fixtureDir = "";
  let fixtureFile = "";

  beforeAll(() => {
    fixtureDir = mkdtempSync(path.join(tmpdir(), "tiny-text-fixture-"));
    fixtureFile = path.join(fixtureDir, "ratchets.json");
    writeFileSync(
      fixtureFile,
      JSON.stringify({ maxLines: {}, apiJsonCasts: {}, tinyText: { [legacyFile]: 1 } }, null, 2),
    );
  });

  afterAll(() => {
    rmSync(fixtureDir, { recursive: true, force: true });
  });

  it("accepts a legacy file at its recorded count", () => {
    expect(messagesWithAllowance(fixtureFile, legacyFile, LEGACY_SOURCE)).toEqual([]);
  });

  it("fails when a legacy file adds one more tiny size", () => {
    const found = messagesWithAllowance(
      fixtureFile,
      legacyFile,
      `${LEGACY_SOURCE}export const extra = "text-[11px]";\n`,
    );

    expect(found.length).toBeGreaterThan(0);
    expect(found[0]).toContain("allowance");
  });

  it("asks for the allowance to shrink when a legacy file drops a tiny size", () => {
    const found = messagesWithAllowance(fixtureFile, legacyFile, "export {};\n");

    expect(found).toHaveLength(1);
    expect(found[0]).toContain("pnpm lint:ratchets");
  });
});
