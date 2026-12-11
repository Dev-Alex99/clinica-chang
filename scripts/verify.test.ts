import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const script = path.resolve(__dirname, "verify.mjs");

const PHASES = ["typecheck", "format:check", "lint", "test", "build"] as const;

type Phase = (typeof PHASES)[number];

let project: string;

/** Writes a package.json whose phase scripts print `output` and exit with `exitCode`. */
function writePhases(
  phases: Partial<Record<Phase, { output: readonly string[]; exitCode?: number }>>,
): void {
  const scripts: Record<string, string> = {};
  for (const phase of PHASES) {
    const { output, exitCode } = phases[phase] ?? { output: [] };
    const body = `${JSON.stringify(output)}.forEach((l) => console.log(l)); process.exit(${String(exitCode ?? 0)});`;
    scripts[phase] = `node -e ${JSON.stringify(body)}`;
  }
  writeFileSync(
    path.join(project, "package.json"),
    `${JSON.stringify({ name: "fixture", private: true, scripts }, null, 2)}\n`,
  );
}

function verify(env: Record<string, string> = {}): { status: number | null; lines: string[] } {
  const childEnv: NodeJS.ProcessEnv = { ...process.env, ...env };
  if (env.CI === undefined) delete childEnv.CI;
  const run = spawnSync("node", [script], { cwd: project, encoding: "utf8", env: childEnv });
  const output = `${run.stdout}${run.stderr}`;
  return { status: run.status, lines: output.split("\n").filter((line) => line.trim() !== "") };
}

const vitestSummary = [
  " RUN  v3.2.7 /repo",
  ...Array.from(
    { length: 120 },
    (_, index) => ` ✓ src/lib/module-${String(index)}.test.ts (4 tests) 12ms`,
  ),
  "",
  " Test Files  120 passed (120)",
  "      Tests  480 passed | 2 skipped (482)",
  "   Start at  10:00:00",
  "   Duration  42.10s",
];

beforeEach(() => {
  project = mkdtempSync(path.join(tmpdir(), "verify-"));
});

afterEach(() => {
  rmSync(project, { recursive: true, force: true });
});

describe("pnpm verify", () => {
  it("prints a short summary with the test count when every phase passes", () => {
    writePhases({
      lint: { output: Array.from({ length: 200 }, (_, index) => `lint noise ${String(index)}`) },
      test: { output: vitestSummary },
      build: { output: Array.from({ length: 300 }, (_, index) => `route /page-${String(index)}`) },
    });

    const { status, lines } = verify();

    expect(status).toBe(0);
    expect(lines.length).toBeLessThanOrEqual(15);
    expect(lines.join("\n")).toContain("480 passed");
    expect(lines.join("\n")).toContain("120 passed");
  });

  it("shows the first error lines and exits non-zero when the typecheck fails, skipping later phases", () => {
    const tscErrors = Array.from(
      { length: 60 },
      (_, index) =>
        `src/lib/module-${String(index)}.ts(3,7): error TS2322: Type 'string' is not assignable to type 'number'.`,
    );
    writePhases({ typecheck: { output: tscErrors, exitCode: 2 }, test: { output: vitestSummary } });

    const { status, lines } = verify();
    const output = lines.join("\n");

    expect(status).toBe(2);
    expect(output).toContain("src/lib/module-0.ts(3,7): error TS2322");
    expect(output).not.toContain("module-59.ts");
    expect(output).toContain(".verify/typecheck.log");
    expect(output).not.toContain("480 passed");
    expect(existsSync(path.join(project, ".verify", "test.log"))).toBe(false);
  });

  it("fails on unformatted files before linting, naming them", () => {
    const prettierOutput = [
      "Checking formatting...",
      "[warn] src/lib/unformatted.ts",
      "[warn] Code style issues found in the above file. Run Prettier with --write to fix.",
    ];
    writePhases({ "format:check": { output: prettierOutput, exitCode: 1 } });

    const { status, lines } = verify();
    const output = lines.join("\n");

    expect(status).toBe(1);
    expect(output).toContain("src/lib/unformatted.ts");
    expect(output).toContain(".verify/format.log");
    expect(existsSync(path.join(project, ".verify", "lint.log"))).toBe(false);
  });

  it("prints the whole log of the failing phase under CI", () => {
    const lintOutput = [
      "/repo/src/a.ts",
      ...Array.from(
        { length: 40 },
        (_, index) =>
          `  ${String(index + 1)}:1  error  Unexpected any  @typescript-eslint/no-explicit-any`,
      ),
      "",
      "✖ 40 problems (40 errors, 0 warnings)",
    ];
    writePhases({ lint: { output: lintOutput, exitCode: 1 } });

    const { status, lines } = verify({ CI: "true" });
    const output = lines.join("\n");

    expect(status).toBe(1);
    expect(output).toContain("40:1  error  Unexpected any");
    expect(output).toContain("✖ 40 problems (40 errors, 0 warnings)");
  });

  it("keeps the full output of every phase in .verify/ of the directory it ran in", () => {
    writePhases({
      test: { output: vitestSummary },
      build: { output: ["build line one", "build line two"] },
    });

    verify();

    for (const log of ["typecheck", "format", "lint", "test", "build"]) {
      expect(existsSync(path.join(project, ".verify", `${log}.log`))).toBe(true);
    }
    expect(readFileSync(path.join(project, ".verify", "test.log"), "utf8")).toContain(
      "module-119.test.ts",
    );
    expect(readFileSync(path.join(project, ".verify", "build.log"), "utf8")).toContain(
      "build line two",
    );
  });
});
