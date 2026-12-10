import { readFile } from "node:fs/promises";
import path from "node:path";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";

const repoRoot = path.resolve(__dirname, "..");
const eslint = new ESLint({ cwd: repoRoot });

async function ruleIdsFor(relativePath: string, code: string): Promise<readonly string[]> {
  const [result] = await eslint.lintText(code, { filePath: path.join(repoRoot, relativePath) });
  return (result?.messages ?? []).map((message) => message.ruleId ?? "fatal");
}

function fillerLines(count: number): string {
  return Array.from({ length: count }, (_, index) => `// filler line ${index + 1}`).join("\n");
}

const MAX_LINES_RULE = "clinica/max-lines-ratchet";
const legacyPath = "src/components/atendimento/clinical/documents-panel.tsx";

describe("file size ratchet", () => {
  it("accepts a legacy oversized file at its recorded size", async () => {
    const source = await readFile(path.join(repoRoot, legacyPath), "utf8");

    const ruleIds = await ruleIdsFor(legacyPath, source);

    expect(ruleIds).not.toContain(MAX_LINES_RULE);
  });

  it("fails when a legacy oversized file grows", async () => {
    const source = await readFile(path.join(repoRoot, legacyPath), "utf8");

    const ruleIds = await ruleIdsFor(legacyPath, `${source}${fillerLines(50)}\n`);

    expect(ruleIds).toContain(MAX_LINES_RULE);
  });

  it("asks for the cap to be lowered when a legacy file shrinks", async () => {
    const ruleIds = await ruleIdsFor(legacyPath, "export {};\n");

    expect(ruleIds).toContain(MAX_LINES_RULE);
  });

  it("caps new files at 600 lines", async () => {
    const newPath = "src/components/example/new-panel.tsx";

    expect(await ruleIdsFor(newPath, `${fillerLines(599)}\nexport {};\n`)).not.toContain(
      MAX_LINES_RULE,
    );
    expect(await ruleIdsFor(newPath, `${fillerLines(600)}\nexport {};\n`)).toContain(MAX_LINES_RULE);
  });
});

const API_CAST_RULE = "clinica/no-api-json-cast";
const componentPath = "src/components/example/patient-card.tsx";

function castFindings(ruleIds: readonly string[]): number {
  return ruleIds.filter((id) => id === API_CAST_RULE).length;
}

describe("API response cast ratchet", () => {
  it("fails on a new `as` assertion over `await res.json()` in a component", async () => {
    const code = [
      "type PatientDto = { readonly id: string };",
      "export async function loadPatient(res: Response): Promise<PatientDto> {",
      "  return (await res.json()) as PatientDto;",
      "}",
      "",
    ].join("\n");

    expect(castFindings(await ruleIdsFor(componentPath, code))).toBe(1);
  });

  it("follows the parsed response through variables, members and destructuring", async () => {
    const code = [
      "type PatientDto = { readonly id: string };",
      "export async function loadPatients(res: Response): Promise<readonly PatientDto[]> {",
      "  const json: unknown = await res.json().catch(() => null);",
      "  const { data } = json as { data: unknown };",
      "  return data as readonly PatientDto[];",
      "}",
      "",
    ].join("\n");

    expect(castFindings(await ruleIdsFor(componentPath, code))).toBe(2);
  });

  it("fails on an `as` assertion over a `fetch` result", async () => {
    const code = [
      "type Payload = { readonly ok: true };",
      "export async function ping(): Promise<Payload> {",
      '  return (await fetch("/api/ping")) as unknown as Payload;',
      "}",
      "",
    ].join("\n");

    expect(castFindings(await ruleIdsFor(componentPath, code))).toBe(1);
  });

  it("allows `as unknown` followed by a type guard", async () => {
    const code = [
      "type PatientDto = { readonly id: string };",
      "function isPatientDto(value: unknown): value is PatientDto {",
      '  return typeof value === "object" && value !== null && "id" in value;',
      "}",
      "export async function loadPatient(res: Response): Promise<PatientDto | null> {",
      "  const json = (await res.json()) as unknown;",
      "  return isPatientDto(json) ? json : null;",
      "}",
      "",
    ].join("\n");

    expect(castFindings(await ruleIdsFor(componentPath, code))).toBe(0);
  });

  it("fails when a legacy file adds one more cast than it is allowed", async () => {
    const source = await readFile(path.join(repoRoot, legacyPath), "utf8");
    const extraCast = [
      "export async function loadExtra(res: Response): Promise<{ readonly id: string }> {",
      "  return (await res.json()) as { readonly id: string };",
      "}",
      "",
    ].join("\n");

    expect(castFindings(await ruleIdsFor(legacyPath, source))).toBe(0);
    expect(castFindings(await ruleIdsFor(legacyPath, `${source}${extraCast}`))).toBeGreaterThan(0);
  });
});

describe("lint scope", () => {
  it.each([".claude/worktrees/agent-x/src/db/seed.ts", ".scratch/00-environment/notes.ts"])(
    "does not lint nested agent worktrees or scratch files (%s)",
    async (relativePath) => {
      expect(await eslint.isPathIgnored(path.join(repoRoot, relativePath))).toBe(true);
    },
  );
});
