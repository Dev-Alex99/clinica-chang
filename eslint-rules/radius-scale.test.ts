import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ESLint } from "eslint";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const repoRoot = path.resolve(__dirname, "..");
const eslint = new ESLint({ cwd: repoRoot });
const RULE = "clinica/radius-scale";

async function messages(relativePath: string, code: string): Promise<string[]> {
  const [result] = await eslint.lintText(code, { filePath: path.join(repoRoot, relativePath) });
  return (result?.messages ?? [])
    .filter((message) => message.ruleId === RULE)
    .map((message) => message.message);
}

/** Lints `code` at `relativePath` through the ESLint CLI with a fixture ratchets file. */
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

describe("radius scale", () => {
  it.each([
    [
      "rounded-xl on a panel",
      'export const A = () => <div className="rounded-xl border">x</div>;\n',
    ],
    ["rounded-2xl behind a variant", 'export const c = "sm:rounded-2xl p-4";\n'],
    ["rounded-sm on a key cap", 'export const c = "rounded-sm border px-1";\n'],
    ["the bare rounded (4 px)", 'export const c = "h-4 w-4 rounded border";\n'],
    ["an arbitrary radius", 'export const c = "rounded-[10px]";\n'],
    ["an off-scale corner", 'export const c = "rounded-t-xl";\n'],
    ["an important leading bang", 'export const c = "!rounded-xl !px-2";\n'],
    ["an important trailing bang", 'export const c = "rounded-sm! px-2";\n'],
    ["a template literal", "export const c = (on: boolean) => `rounded-xs ${on ? 'a' : 'b'}`;\n"],
  ])("rejects %s in a new file", async (_label, code) => {
    expect(await messages(newFile, code)).toHaveLength(1);
  });

  it("allows the scale, its corners and words that only contain the class name", async () => {
    const code =
      'export const c = "rounded-md rounded-lg rounded-full rounded-none rounded-t-lg ' +
      'focus:rounded-md rounded-bl-full !rounded-lg rounded-md! not-rounded-xl-text";\n';

    expect(await messages(newFile, code)).toEqual([]);
  });

  it("leaves tests alone, whose strings are prose", async () => {
    const code = 'it("returns the BMI rounded to one decimal", () => {});\n';

    expect(await messages("src/components/ui/sample-card.test.tsx", code)).toEqual([]);
  });
});

describe("radius scale with a recorded allowance (a fixture ratchets file)", () => {
  const legacyFile = "src/components/ui/panel.tsx";
  const LEGACY_SOURCE = 'export const panel = "rounded-xl border";\n';
  let fixtureDir = "";
  let fixtureFile = "";

  beforeAll(() => {
    fixtureDir = mkdtempSync(path.join(tmpdir(), "radius-scale-fixture-"));
    fixtureFile = path.join(fixtureDir, "ratchets.json");
    writeFileSync(
      fixtureFile,
      JSON.stringify(
        { maxLines: {}, apiJsonCasts: {}, offScaleRadius: { [legacyFile]: 1 } },
        null,
        2,
      ),
    );
  });

  afterAll(() => {
    rmSync(fixtureDir, { recursive: true, force: true });
  });

  it("accepts a legacy file at its recorded count", () => {
    expect(messagesWithAllowance(fixtureFile, legacyFile, LEGACY_SOURCE)).toEqual([]);
  });

  it("fails when a legacy file adds one more off-scale radius", () => {
    const found = messagesWithAllowance(
      fixtureFile,
      legacyFile,
      `${LEGACY_SOURCE}export const extra = "rounded-2xl";\n`,
    );

    expect(found.length).toBeGreaterThan(0);
    expect(found[0]).toContain("allowance");
  });

  it("asks for the allowance to shrink when a legacy file drops one", () => {
    const found = messagesWithAllowance(fixtureFile, legacyFile, "export {};\n");

    expect(found).toHaveLength(1);
    expect(found[0]).toContain("pnpm lint:ratchets");
  });
});
