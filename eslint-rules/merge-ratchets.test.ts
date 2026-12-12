import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const repoRoot = path.resolve(__dirname, "..");

/** Files a repository needs to run the versioned merge driver, copied from this checkout. */
const DRIVER_FILES = [
  ".gitattributes",
  "scripts/setup-git.mjs",
  "scripts/merge-ratchets.mjs",
  "eslint-rules/ratchets-file.mjs",
];

interface Ratchets {
  maxLines: Record<string, number>;
  apiJsonCasts: Record<string, number>;
  rawDbImports?: Record<string, number>;
  tinyText?: Record<string, number>;
  nativeValidation?: Record<string, number>;
}

const BASE: Ratchets = {
  maxLines: { "src/a.tsx": 900, "src/b.tsx": 800, "src/c.tsx": 700 },
  apiJsonCasts: { "src/a.tsx": 3, "src/b.tsx": 2 },
};

let repo: string;

function git(...args: string[]): string {
  return execFileSync(
    "git",
    ["-c", "user.name=Test", "-c", "user.email=test@example.com", ...args],
    {
      cwd: repo,
      encoding: "utf8",
    },
  );
}

function writeRatchets(content: Ratchets | string): void {
  writeFileSync(
    path.join(repo, "eslint-rules/ratchets.json"),
    typeof content === "string" ? content : `${JSON.stringify(content, null, 2)}\n`,
  );
}

function readRatchets(): unknown {
  return JSON.parse(readFileSync(path.join(repo, "eslint-rules/ratchets.json"), "utf8"));
}

function commit(message: string): void {
  git("add", "-A");
  git("commit", "-q", "--allow-empty", "-m", message);
}

function runSetup(): { status: number | null; output: string } {
  const run = spawnSync("node", ["scripts/setup-git.mjs"], { cwd: repo, encoding: "utf8" });
  return { status: run.status, output: `${run.stdout}${run.stderr}` };
}

/** Merges `left` into `right`, each starting from the base commit, and returns the merge outcome. */
function mergeBranches(
  left: Ratchets | string,
  right: Ratchets | string,
): { status: number | null; output: string } {
  git("checkout", "-q", "-b", "left", "main");
  writeRatchets(left);
  commit("refactor: left");
  git("checkout", "-q", "-b", "right", "main");
  writeRatchets(right);
  commit("refactor: right");
  const run = spawnSync(
    "git",
    ["-c", "user.name=Test", "-c", "user.email=test@example.com", "merge", "--no-edit", "left"],
    { cwd: repo, encoding: "utf8" },
  );
  return { status: run.status, output: `${run.stdout}${run.stderr}` };
}

beforeEach(() => {
  repo = mkdtempSync(path.join(tmpdir(), "merge-ratchets-"));
  git("init", "-q", "-b", "main");
  for (const file of DRIVER_FILES) {
    mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
    copyFileSync(path.join(repoRoot, file), path.join(repo, file));
  }
  // The driver loads zod through `ratchets-file.mjs`, as it does in a real checkout.
  symlinkSync(path.join(repoRoot, "node_modules"), path.join(repo, "node_modules"), "dir");
  writeFileSync(path.join(repo, ".gitignore"), "node_modules\n");
  writeRatchets(BASE);
  commit("chore: base");
});

afterEach(() => {
  rmSync(repo, { recursive: true, force: true });
});

describe("ratchets.json merge driver", () => {
  it("registers the driver in the repository config", () => {
    expect(runSetup().status).toBe(0);

    expect(git("config", "--get", "merge.ratchets.driver").trim()).toBe(
      "node scripts/merge-ratchets.mjs %A %B",
    );
  });

  it("merges two branches that lower different caps into the per-file minimum, without a conflict", () => {
    runSetup();

    const { status, output } = mergeBranches(
      {
        maxLines: { "src/a.tsx": 850, "src/b.tsx": 800, "src/c.tsx": 700 },
        apiJsonCasts: { "src/a.tsx": 3, "src/b.tsx": 1 },
      },
      {
        maxLines: { "src/a.tsx": 900, "src/b.tsx": 750, "src/c.tsx": 700 },
        apiJsonCasts: { "src/a.tsx": 2, "src/b.tsx": 2 },
      },
    );

    expect(status, output).toBe(0);
    expect(readRatchets()).toEqual({
      maxLines: { "src/a.tsx": 850, "src/b.tsx": 750, "src/c.tsx": 700 },
      apiJsonCasts: { "src/a.tsx": 2, "src/b.tsx": 1 },
    });
  });

  it("does not carry over a cap that one branch raises", () => {
    runSetup();

    const { status, output } = mergeBranches(
      { ...BASE, maxLines: { ...BASE.maxLines, "src/a.tsx": 950 } },
      { ...BASE, maxLines: { ...BASE.maxLines, "src/b.tsx": 780 } },
    );

    expect(status, output).toBe(0);
    expect(readRatchets()).toEqual({
      ...BASE,
      maxLines: { "src/a.tsx": 900, "src/b.tsx": 780, "src/c.tsx": 700 },
    });
  });

  it("drops an entry that either branch removed, and does not adopt one that a single branch added", () => {
    runSetup();

    const { status, output } = mergeBranches(
      { maxLines: { "src/a.tsx": 900, "src/b.tsx": 800 }, apiJsonCasts: { "src/a.tsx": 3 } },
      { ...BASE, apiJsonCasts: { ...BASE.apiJsonCasts, "src/new.tsx": 1 } },
    );

    expect(status, output).toBe(0);
    expect(readRatchets()).toEqual({
      maxLines: { "src/a.tsx": 900, "src/b.tsx": 800 },
      apiJsonCasts: { "src/a.tsx": 3 },
    });
  });

  it("keeps the raw-handle list of the side that has it when the other branch predates that ratchet", () => {
    runSetup();

    const { status, output } = mergeBranches(
      { ...BASE, rawDbImports: { "src/a.tsx": 1, "src/b.tsx": 2 } },
      { ...BASE, maxLines: { ...BASE.maxLines, "src/c.tsx": 650 } },
    );

    expect(status, output).toBe(0);
    expect(readRatchets()).toEqual({
      maxLines: { "src/a.tsx": 900, "src/b.tsx": 800, "src/c.tsx": 650 },
      apiJsonCasts: BASE.apiJsonCasts,
      rawDbImports: { "src/a.tsx": 1, "src/b.tsx": 2 },
    });
  });

  it("lowers the raw-handle list like any other ratchet when both sides have it", () => {
    runSetup();

    const { status, output } = mergeBranches(
      { ...BASE, rawDbImports: { "src/a.tsx": 1, "src/b.tsx": 2 } },
      { ...BASE, rawDbImports: { "src/b.tsx": 1 } },
    );

    expect(status, output).toBe(0);
    expect(readRatchets()).toEqual({ ...BASE, rawDbImports: { "src/b.tsx": 1 } });
  });

  it("keeps the tiny-text list of the side that has it when the other branch predates that ratchet", () => {
    runSetup();

    const adopted = mergeBranches(
      { ...BASE, tinyText: { "src/a.tsx": 12, "src/b.tsx": 4 } },
      { ...BASE, maxLines: { ...BASE.maxLines, "src/c.tsx": 650 } },
    );

    expect(adopted.status, adopted.output).toBe(0);
    expect(readRatchets()).toEqual({
      maxLines: { "src/a.tsx": 900, "src/b.tsx": 800, "src/c.tsx": 650 },
      apiJsonCasts: BASE.apiJsonCasts,
      tinyText: { "src/a.tsx": 12, "src/b.tsx": 4 },
    });
  });

  it("lowers the tiny-text list per file when both sides have it", () => {
    runSetup();

    const { status, output } = mergeBranches(
      { ...BASE, tinyText: { "src/a.tsx": 12, "src/b.tsx": 4 } },
      { ...BASE, tinyText: { "src/a.tsx": 7 } },
    );

    expect(status, output).toBe(0);
    expect(readRatchets()).toEqual({ ...BASE, tinyText: { "src/a.tsx": 7 } });
  });

  it("keeps the native-validation list of the side that has it when the other predates it", () => {
    runSetup();

    const adopted = mergeBranches(
      { ...BASE, nativeValidation: { "src/a.tsx": 3, "src/b.tsx": 1 } },
      { ...BASE, maxLines: { ...BASE.maxLines, "src/c.tsx": 650 } },
    );
    expect(adopted.status, adopted.output).toBe(0);
    expect(readRatchets()).toEqual({
      maxLines: { "src/a.tsx": 900, "src/b.tsx": 800, "src/c.tsx": 650 },
      apiJsonCasts: BASE.apiJsonCasts,
      nativeValidation: { "src/a.tsx": 3, "src/b.tsx": 1 },
    });
  });

  it("lowers the native-validation list per file when both sides have it", () => {
    runSetup();

    const { status, output } = mergeBranches(
      { ...BASE, nativeValidation: { "src/a.tsx": 3, "src/b.tsx": 1 } },
      { ...BASE, nativeValidation: { "src/a.tsx": 2 } },
    );

    expect(status, output).toBe(0);
    expect(readRatchets()).toEqual({ ...BASE, nativeValidation: { "src/a.tsx": 2 } });
  });

  // Git runs ours' copy of the driver, so a branch that adds a ratchet brings a section this
  // copy has never heard of. The 06/02 merge (2026-12-12) conflicted on `nativeValidation` that
  // way, although the merged driver accepted it when run by hand.
  it("merges a section that this copy of the driver does not know yet, without a conflict", () => {
    runSetup();

    const newerSide = JSON.stringify({
      ...BASE,
      futureRatchet: { "src/b.tsx": 2, "src/a.tsx": 5 },
    });
    const { status, output } = mergeBranches(newerSide, {
      ...BASE,
      maxLines: { ...BASE.maxLines, "src/c.tsx": 650 },
    });

    expect(status, output).toBe(0);
    expect(readRatchets()).toEqual({
      maxLines: { "src/a.tsx": 900, "src/b.tsx": 800, "src/c.tsx": 650 },
      apiJsonCasts: BASE.apiJsonCasts,
      futureRatchet: { "src/a.tsx": 5, "src/b.tsx": 2 },
    });
  });

  it("reports a conflict, naming the problem, when a side is not a valid ratchets file", () => {
    runSetup();

    const { status, output } = mergeBranches(
      { ...BASE, maxLines: { ...BASE.maxLines, "src/a.tsx": 850 } },
      JSON.stringify({ maxLines: { "src/a.tsx": "900" }, apiJsonCasts: {} }),
    );

    expect(status).not.toBe(0);
    expect(output).toContain("CONFLICT");
    expect(output).toContain("src/a.tsx");
  });
});
