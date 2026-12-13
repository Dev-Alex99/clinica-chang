import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { ESLint } from "eslint";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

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
// A large data catalog, unlikely to be split: the fixture of a legacy oversized file.
const legacyPath = "src/lib/catalogs/br-clinical-catalogs.ts";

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
    expect(await ruleIdsFor(newPath, `${fillerLines(600)}\nexport {};\n`)).toContain(
      MAX_LINES_RULE,
    );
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

  it.each([
    [
      "a typed variable",
      [
        "export async function loadPatient(res: Response): Promise<string> {",
        "  const data: PatientDto = await res.json();",
        "  return data.id;",
        "}",
      ],
    ],
    [
      "a typed variable assigned later",
      [
        "export async function loadPatient(res: Response): Promise<string> {",
        "  let data: PatientDto | null = null;",
        "  data = await res.json();",
        "  return data?.id ?? '';",
        "}",
      ],
    ],
    [
      "a typed `.then` callback parameter",
      [
        "export function loadPatient(): Promise<string> {",
        '  return fetch("/api/patient").then((r) => r.json()).then((data: PatientDto) => data.id);',
        "}",
      ],
    ],
    [
      "a function with a declared return type",
      [
        "export async function loadPatient(res: Response): Promise<PatientDto> {",
        "  return res.json();",
        "}",
      ],
    ],
    [
      "an arrow function with a declared return type",
      ["export const loadPatient = async (res: Response): Promise<PatientDto> => res.json();"],
    ],
  ])(
    "fails when the parsed response is given a type through %s, without `as`",
    async (_label, lines) => {
      const code = ["type PatientDto = { readonly id: string };", ...lines, ""].join("\n");

      expect(castFindings(await ruleIdsFor(componentPath, code))).toBe(1);
    },
  );

  it("allows typing the response as unknown, and typing the Response object itself", async () => {
    const code = [
      "export async function load(): Promise<unknown> {",
      '  const res: Response = await fetch("/api/patient");',
      "  const body: unknown = await res.json();",
      "  return body;",
      "}",
      "export function raw(res: Response): Promise<unknown> {",
      "  return res.json();",
      "}",
      "export function ping(): Promise<boolean> {",
      '  return fetch("/api/ping").then((response: Response) => response.ok);',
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

const NO_DISABLE_RULE = "clinica/no-ratchet-disable";
const castLines = [
  "type PatientDto = { readonly id: string };",
  "export async function loadPatient(res: Response): Promise<PatientDto> {",
];

describe("inline directives against the ratchets", () => {
  it.each([
    [
      "an eslint-disable-next-line naming a clinica rule",
      [
        ...castLines,
        "  // eslint-disable-next-line clinica/no-api-json-cast",
        "  return (await res.json()) as PatientDto;",
        "}",
      ],
    ],
    [
      "an eslint-disable-line naming a clinica rule",
      [
        ...castLines,
        "  return (await res.json()) as PatientDto; // eslint-disable-line clinica/no-api-json-cast",
        "}",
      ],
    ],
    [
      "a block eslint-disable naming a clinica rule",
      ["/* eslint-disable clinica/max-lines-ratchet */", "export {};"],
    ],
    ["a blanket block eslint-disable", ["/* eslint-disable */", "export {};"]],
    [
      "a blanket eslint-disable-line",
      [...castLines, "  return (await res.json()) as PatientDto; // eslint-disable-line", "}"],
    ],
    [
      "a directive that also disables this rule",
      ["/* eslint-disable clinica/no-ratchet-disable, clinica/max-lines-ratchet */", "export {};"],
    ],
    [
      "an inline config comment turning a clinica rule off",
      ['/* eslint clinica/max-lines-ratchet: "off" */', "export {};"],
    ],
  ])("rejects %s", async (_label, lines) => {
    expect(await ruleIdsFor(componentPath, `${lines.join("\n")}\n`)).toContain(NO_DISABLE_RULE);
  });

  it("still allows naming other rules", async () => {
    const code = [
      "export function warn(): void {",
      "  // eslint-disable-next-line no-console",
      '  console.warn("x");',
      "}",
      "",
    ];

    expect(await ruleIdsFor(componentPath, code.join("\n"))).toEqual([]);
  });

  it("fails on a disable directive that suppresses nothing", async () => {
    const code = ["// eslint-disable-next-line no-console", "export const answer = 42;", ""];
    const [result] = await eslint.lintText(code.join("\n"), {
      filePath: path.join(repoRoot, componentPath),
    });

    expect(result?.errorCount).toBe(1);
    expect(result?.messages[0]?.message).toMatch(/Unused eslint-disable directive/);
  });
});

describe("audit_logs writes", () => {
  const directInsert = [
    'import { db } from "@/db";',
    'import { auditLogs } from "@/db/schema";',
    "export async function log(): Promise<void> {",
    '  await db.insert(auditLogs).values({ action: "ANYTHING", resourceType: "x" });',
    "}",
    "",
  ].join("\n");
  const namespacedInsert = [
    'import { db } from "@/db";',
    'import * as schema from "@/db/schema";',
    "export async function log(): Promise<void> {",
    '  await db.transaction(async (tx) => tx.insert(schema.auditLogs).values({ action: "X", resourceType: "x" }));',
    "}",
    "",
  ].join("\n");

  it.each([
    ["a direct insert", directInsert],
    ["an insert through the schema namespace", namespacedInsert],
  ])("rejects %s outside the audit service", async (_label, code) => {
    expect(await ruleIdsFor("src/lib/patients/patient-notes.ts", code)).toContain(
      "no-restricted-syntax",
    );
  });

  it.each([
    "src/lib/audit/audit-service.ts",
    "src/db/seed-demo-records.ts",
    "src/lib/audit/audit-history.test.ts",
  ])("allows it in %s", async (relativePath) => {
    expect(await ruleIdsFor(relativePath, directInsert)).not.toContain("no-restricted-syntax");
  });
});

describe("measurement for `pnpm lint:ratchets`", () => {
  /**
   * Lints `code` as if it lived at `relativePath` through the ESLint CLI, the way
   * `scripts/lint-ratchets.mjs` measures (`measure`), or the way `pnpm lint` checks.
   */
  function cliRuleIds(
    relativePath: string,
    code: string,
    env: Readonly<Record<string, string>> = { CLINICA_RATCHETS_MEASURE: "1" },
  ): string[] {
    const run = spawnSync(
      "pnpm",
      ["exec", "eslint", "--format", "json", "--stdin", "--stdin-filename", relativePath],
      {
        cwd: repoRoot,
        input: code,
        encoding: "utf8",
        env: { ...process.env, ...env },
      },
    );
    const results: unknown = JSON.parse(run.stdout);
    if (!Array.isArray(results)) throw new Error("Unexpected ESLint output");
    return results.flatMap((result: { messages: Array<{ ruleId: string | null }> }) =>
      result.messages.map((message) => message.ruleId ?? "fatal"),
    );
  }

  const castCode = [
    "type Dto = { readonly id: string };",
    "export async function load(res: Response): Promise<Dto> {",
    "  return (await res.json()) as Dto;",
    "}",
    "",
  ].join("\n");

  // `apiJsonCasts` in ratchets.json is empty since the cashier dropped the last casts (spec
  // 05/06): the measurement is checked on application code with no allowance of its own, and
  // on a fixture ratchets file that records one (below).
  it("counts every cast in application code", () => {
    expect(cliRuleIds("src/components/example/load.ts", castCode)).toContain(API_CAST_RULE);
  });

  describe("with recorded allowances (a fixture ratchets file, not the real one)", () => {
    // An existing file, as `ratchets.json` may only list files that exist; its source is
    // replaced by `castCode` through stdin.
    const allowedPath = "src/components/ui/panel.tsx";
    let fixtureDir = "";
    let fixtureFile = "";

    beforeAll(() => {
      fixtureDir = mkdtempSync(path.join(tmpdir(), "ratchets-fixture-"));
      fixtureFile = path.join(fixtureDir, "ratchets.json");
      writeFileSync(
        fixtureFile,
        JSON.stringify({ maxLines: {}, apiJsonCasts: { [allowedPath]: 1 } }, null, 2),
      );
    });

    afterAll(() => {
      rmSync(fixtureDir, { recursive: true, force: true });
    });

    it("lets the lint accept the cast the fixture allows", () => {
      expect(
        cliRuleIds(allowedPath, castCode, { CLINICA_RATCHETS_FILE: fixtureFile }),
      ).not.toContain(API_CAST_RULE);
    });

    it("still counts that cast while measuring: the recorded allowances are ignored", () => {
      expect(
        cliRuleIds(allowedPath, castCode, {
          CLINICA_RATCHETS_FILE: fixtureFile,
          CLINICA_RATCHETS_MEASURE: "1",
        }),
      ).toContain(API_CAST_RULE);
    });
  });

  it("counts nothing where the lint does not apply the rule (e2e, scripts)", () => {
    expect(cliRuleIds("e2e/helpers/load.ts", castCode)).not.toContain(API_CAST_RULE);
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
