import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { ESLint } from "eslint";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const repoRoot = path.resolve(__dirname, "..");
const eslint = new ESLint({ cwd: repoRoot });
const RULE = "clinica/form-no-native-validation";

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

const newFile = "src/components/recepcao/sample-form.tsx";

describe("native form validation lint", () => {
  it("rejects a new <form> without noValidate", async () => {
    const code =
      "export const A = () => <form onSubmit={() => undefined}><input required /></form>;\n";

    const found = await messages(newFile, code);

    expect(found).toHaveLength(1);
    expect(found[0]).toContain("Form");
  });

  it("rejects noValidate={false}", async () => {
    expect(
      await messages(newFile, "export const A = () => <form noValidate={false} />;\n"),
    ).toHaveLength(1);
  });

  it("accepts a <form noValidate> and the kit's Form", async () => {
    const code =
      'import { Form } from "@/components/ui/form";\n' +
      "export const A = () => <form noValidate />;\n" +
      "export const B = () => <Form onSubmit={() => undefined}>x</Form>;\n";

    expect(await messages(newFile, code)).toEqual([]);
  });
});

describe("native form validation ratchet (a fixture ratchets file)", () => {
  // Must exist: ratchets.json may only list files that do. Its source comes through stdin.
  const legacyFile = "src/components/ui/panel.tsx";
  const LEGACY_SOURCE = "export const A = () => <form />;\n";
  let fixtureDir = "";
  let fixtureFile = "";

  beforeAll(() => {
    fixtureDir = mkdtempSync(path.join(tmpdir(), "native-validation-fixture-"));
    fixtureFile = path.join(fixtureDir, "ratchets.json");
    writeFileSync(
      fixtureFile,
      JSON.stringify({ maxLines: {}, apiJsonCasts: {}, nativeValidation: { [legacyFile]: 1 } }),
    );
  });

  afterAll(() => {
    rmSync(fixtureDir, { recursive: true, force: true });
  });

  it("accepts a legacy file at its recorded count", () => {
    expect(messagesWithAllowance(fixtureFile, legacyFile, LEGACY_SOURCE)).toEqual([]);
  });

  it("fails when a legacy file adds one more form without noValidate", () => {
    const found = messagesWithAllowance(
      fixtureFile,
      legacyFile,
      `${LEGACY_SOURCE}export const B = () => <form />;\n`,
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
