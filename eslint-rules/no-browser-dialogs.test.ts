import path from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(__dirname, "..");
const eslint = new ESLint({ cwd: repoRoot });
const componentPath = "src/components/example/remove-button.tsx";

async function ruleIdsFor(code: string): Promise<readonly string[]> {
  const [result] = await eslint.lintText(code, { filePath: path.join(repoRoot, componentPath) });
  return (result?.messages ?? []).map((message) => message.ruleId ?? "fatal");
}

describe("browser dialogs", () => {
  it.each([
    'export const ok = window.confirm("Remover?");',
    'export const ok = confirm("Remover?");',
    'export const ok = globalThis.confirm("Remover?");',
    'window.alert("Salvo");\nexport {};',
    'export const name = prompt("Nome?");',
  ])("are refused: %s", async (code) => {
    expect((await ruleIdsFor(code)).length).toBeGreaterThan(0);
  });

  it("leave the beforeunload prompt alone", async () => {
    const code = [
      "export function guard(event: BeforeUnloadEvent): void {",
      "  event.preventDefault();",
      "}",
      'window.addEventListener("beforeunload", guard);',
    ].join("\n");

    expect(await ruleIdsFor(code)).toEqual([]);
  });
});
