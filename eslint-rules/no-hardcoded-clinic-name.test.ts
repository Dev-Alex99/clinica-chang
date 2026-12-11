import path from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(__dirname, "..");
const eslint = new ESLint({ cwd: repoRoot });
const RULE = "clinica/no-hardcoded-clinic-name";

async function findings(relativePath: string, code: string): Promise<number> {
  const [result] = await eslint.lintText(code, { filePath: path.join(repoRoot, relativePath) });
  return (result?.messages ?? []).filter((message) => message.ruleId === RULE).length;
}

const component = "src/components/recepcao/greeting.tsx";

describe("hard-coded clinic name", () => {
  it.each([
    ["a string", 'export const text = "Bem-vindo à Clínica Chang";\n'],
    [
      "a template",
      "export const text = (name: string) => `Olá, ${name}! Sua consulta na CLINICA CHANG`;\n",
    ],
    ["JSX text", "export const Title = () => <h1>Clínica Chang</h1>;\n"],
    ["a file name", "export const file = (date: string) => `clinica-chang-caixa-${date}.csv`;\n"],
  ])("rejects %s in application code", async (_label, code) => {
    expect(await findings(component, code)).toBe(1);
  });

  it("accepts the logo module's import path, internal identifiers and comments", async () => {
    const code = [
      'import { ClinicaChangLogo } from "@/components/brand/clinica-chang-logo";',
      'export const bucket = "local-clinica-chang-documents";',
      'export const seed = "clinica-chang:dev-only:mfa-totp-secret-aes-256-gcm:v1";',
      "// The Clínica Chang palette.",
      "export { ClinicaChangLogo };",
      "",
    ].join("\n");

    expect(await findings(component, code)).toBe(0);
  });

  it("leaves the platform name's default and tests alone", async () => {
    const code = 'export const name = "Clínica Chang";\n';

    expect(await findings("src/lib/env.ts", code)).toBe(0);
    expect(await findings("src/lib/finance/finance-service.test.ts", code)).toBe(0);
  });
});
