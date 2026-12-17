import { existsSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const SRC = resolve(__dirname, "../../..");
const ENTRY = resolve(SRC, "components/atendimento/psychology-encounter-workspace.tsx");
const CLINICAL_DIR = resolve(SRC, "components/atendimento/clinical");
const LOCAL_DRAFT_DIR = resolve(SRC, "lib/client/local-draft");

/** Medical endpoints the psychology workspace must never name (D4, CFP sigilo). */
const MEDICAL_ENDPOINTS: readonly string[] = [
  "/clinical-records",
  "/allergies",
  "/allergy-reports",
  "/conditions",
  "/medications",
  "/vital-signs",
  "/observations",
  "/summary",
  "/external-exam-results",
  "/exam-orders",
  "/immunotherapy",
  "/chart-access",
];

const IMPORT_PATTERN =
  /(?:import|export)\s[^"';]*?from\s+["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;

function resolveModule(fromFile: string, specifier: string): string | null {
  let base: string;
  if (specifier.startsWith("@/")) {
    base = join(SRC, specifier.slice(2));
  } else if (specifier.startsWith(".")) {
    base = resolve(dirname(fromFile), specifier);
  } else {
    return null; // A package: not part of the app's own data access.
  }
  for (const candidate of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    join(base, "index.ts"),
    join(base, "index.tsx"),
  ]) {
    if (existsSync(candidate) && /\.tsx?$/.test(candidate)) {
      return candidate;
    }
  }
  return null;
}

/** Every source file the workspace reaches through its imports, the entry included. */
function importGraph(entry: string): ReadonlySet<string> {
  const seen = new Set<string>();
  const pending = [entry];
  while (pending.length > 0) {
    const file = pending.pop();
    if (file === undefined || seen.has(file)) continue;
    seen.add(file);
    for (const match of readFileSync(file, "utf8").matchAll(IMPORT_PATTERN)) {
      const specifier = match[1] ?? match[2];
      if (specifier === undefined) continue;
      const target = resolveModule(file, specifier);
      if (target !== null && !seen.has(target)) pending.push(target);
    }
  }
  return seen;
}

/** The workspace's own component files: the ones ticket 05/11 owns. */
function isWorkspaceComponent(file: string): boolean {
  return file === ENTRY || file.startsWith(resolve(SRC, "components/atendimento/psychology"));
}

/** Direct imports of one file, resolved to source files of the app. */
function directImports(file: string): readonly string[] {
  return [...readFileSync(file, "utf8").matchAll(IMPORT_PATTERN)]
    .map((match) => match[1] ?? match[2])
    .filter((specifier): specifier is string => specifier !== undefined)
    .map((specifier) => resolveModule(file, specifier))
    .filter((target): target is string => target !== null);
}

/** A call that reads from the server: `fetch(`, `apiFetch(` or a live `EventSource`. */
const DATA_READ_PATTERN = /\b(?:apiFetch|fetch)\s*\(|new\s+EventSource\s*\(/;

/** An `/api/v1/…` URL written as a string or template literal (comments name them after a verb). */
const API_URL_PATTERN = /["'`](\/api\/v1\/[^"'`\s]*)/g;

describe("psychology workspace isolation (spec 05, D4)", () => {
  const graph = importGraph(ENTRY);
  const files = [...graph];

  it("walks the real graph (it reaches the session form and the UI primitives)", () => {
    const reached = files.map((file) => relative(SRC, file));
    expect(reached).toContain("components/atendimento/psychology/session-form.tsx");
    expect(reached).toContain("components/ui/button.tsx");
  });

  it("no workspace component imports the medical workspace (atendimento/clinical) directly", () => {
    const offenders = files.filter(isWorkspaceComponent).flatMap((file) =>
      directImports(file)
        .filter((target) => target.startsWith(`${CLINICAL_DIR}/`))
        .map((target) => `${relative(SRC, file)} -> ${relative(SRC, target)}`),
    );
    expect(offenders).toEqual([]);
  });

  it("every atendimento/clinical module it reaches is schemas and helpers that read no data", () => {
    const readers = files
      .filter((file) => file.startsWith(`${CLINICAL_DIR}/`))
      .filter((file) => DATA_READ_PATTERN.test(readFileSync(file, "utf8")))
      .map((file) => relative(SRC, file));
    expect(readers).toEqual([]);
  });

  it("no module it reaches calls a medical endpoint", () => {
    const offenders = files.flatMap((file) =>
      [...readFileSync(file, "utf8").matchAll(API_URL_PATTERN)]
        .map((match) => match[1] ?? "")
        .filter((url) => MEDICAL_ENDPOINTS.some((endpoint) => url.includes(endpoint)))
        .map((url) => `${relative(SRC, file)}: ${url}`),
    );
    expect(offenders).toEqual([]);
  });

  it("keeps no copy of the session in the browser: it reaches no local-draft module (ticket fiabilidad/01)", () => {
    const offenders = files
      .filter((file) => file.startsWith(`${LOCAL_DRAFT_DIR}/`))
      .map((file) => relative(SRC, file));
    expect(offenders).toEqual([]);
  });
});
