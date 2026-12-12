import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const script = path.resolve(__dirname, "../scripts/check-ratchet-caps.mjs");

interface Ratchets {
  maxLines: Record<string, number>;
  apiJsonCasts: Record<string, number>;
  rawDbImports?: Record<string, number>;
  tinyText?: Record<string, number>;
  nativeValidation?: Record<string, number>;
}

const BASE: Ratchets = {
  maxLines: { "src/big.tsx": 900 },
  apiJsonCasts: { "src/big.tsx": 3 },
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
  mkdirSync(path.join(repo, "eslint-rules"), { recursive: true });
  writeFileSync(
    path.join(repo, "eslint-rules/ratchets.json"),
    typeof content === "string" ? content : `${JSON.stringify(content, null, 2)}\n`,
  );
}

function commit(message: string): void {
  git("add", "-A");
  git("commit", "-q", "--allow-empty", "-m", message);
}

function checkAgainstMain(): { status: number | null; output: string } {
  const run = spawnSync("node", [script, "--base", "main"], { cwd: repo, encoding: "utf8" });
  return { status: run.status, output: `${run.stdout}${run.stderr}` };
}

beforeEach(() => {
  repo = mkdtempSync(path.join(tmpdir(), "ratchet-caps-"));
  git("init", "-q", "-b", "main");
  writeRatchets(BASE);
  commit("chore: base");
  git("checkout", "-q", "-b", "feature");
});

afterEach(() => {
  rmSync(repo, { recursive: true, force: true });
});

describe("check-ratchet-caps", () => {
  it("passes when the caps are unchanged or lowered", () => {
    writeRatchets({ maxLines: { "src/big.tsx": 850 }, apiJsonCasts: {} });
    commit("refactor: shrink big.tsx");

    expect(checkAgainstMain().status).toBe(0);
  });

  it("fails when a cap is raised and names the file", () => {
    writeRatchets({ ...BASE, maxLines: { "src/big.tsx": 950 } });
    commit("feat: grow big.tsx");

    const { status, output } = checkAgainstMain();

    expect(status).toBe(1);
    expect(output).toContain("src/big.tsx");
    expect(output).toContain("900 -> 950");
  });

  it("fails when a new file gets an allowance", () => {
    writeRatchets({ ...BASE, apiJsonCasts: { ...BASE.apiJsonCasts, "src/new.tsx": 1 } });
    commit("feat: new cast");

    const { status, output } = checkAgainstMain();

    expect(status).toBe(1);
    expect(output).toContain("src/new.tsx");
  });

  it("lets the branch that adopts the raw-handle ratchet record today's importers", () => {
    writeRatchets({ ...BASE, rawDbImports: { "src/big.tsx": 1, "src/other.ts": 2 } });
    commit("feat(lint): adopt the raw database handle ratchet");

    expect(checkAgainstMain().status).toBe(0);
  });

  it("fails when a file gains a raw-handle allowance after the ratchet was adopted", () => {
    git("checkout", "-q", "main");
    writeRatchets({ ...BASE, rawDbImports: { "src/big.tsx": 1 } });
    commit("feat(lint): adopt the raw database handle ratchet");
    git("checkout", "-q", "-B", "feature");
    writeRatchets({ ...BASE, rawDbImports: { "src/big.tsx": 1, "src/new.ts": 1 } });
    commit("feat: new raw import");

    const { status, output } = checkAgainstMain();

    expect(status).toBe(1);
    expect(output).toContain("rawDbImports: src/new.ts gained an allowance of 1");
  });

  it("lets the branch that adopts the tiny-text ratchet record today's counts", () => {
    writeRatchets({ ...BASE, tinyText: { "src/big.tsx": 14 } });
    commit("feat(lint): adopt the tiny text ratchet");

    expect(checkAgainstMain().status).toBe(0);
  });

  it("fails when a file's tiny-text count rises after the ratchet was adopted", () => {
    git("checkout", "-q", "main");
    writeRatchets({ ...BASE, tinyText: { "src/big.tsx": 14 } });
    commit("feat(lint): adopt the tiny text ratchet");
    git("checkout", "-q", "-B", "feature");
    writeRatchets({ ...BASE, tinyText: { "src/big.tsx": 15 } });
    commit("feat: one more tiny label");

    const { status, output } = checkAgainstMain();

    expect(status).toBe(1);
    expect(output).toContain("tinyText: src/big.tsx 14 -> 15");
  });

  it("lets the branch that adopts the native-validation ratchet record today's counts", () => {
    writeRatchets({ ...BASE, nativeValidation: { "src/big.tsx": 3 } });
    commit("feat(lint): adopt the native form validation ratchet");

    expect(checkAgainstMain().status).toBe(0);
  });

  it("fails when a file's native-validation count rises after the ratchet was adopted", () => {
    git("checkout", "-q", "main");
    writeRatchets({ ...BASE, nativeValidation: { "src/big.tsx": 3 } });
    commit("feat(lint): adopt the native form validation ratchet");
    git("checkout", "-q", "-B", "feature");
    writeRatchets({ ...BASE, nativeValidation: { "src/big.tsx": 4 } });
    commit("feat: one more native form");

    const { status, output } = checkAgainstMain();

    expect(status).toBe(1);
    expect(output).toContain("nativeValidation: src/big.tsx 3 -> 4");
  });

  it("compares against the merge-base, so caps lowered on the target branch later do not count", () => {
    git("checkout", "-q", "main");
    writeRatchets({ maxLines: { "src/big.tsx": 800 }, apiJsonCasts: BASE.apiJsonCasts });
    commit("refactor: shrink big.tsx on main");
    git("checkout", "-q", "feature");
    commit("feat: unrelated");

    expect(checkAgainstMain().status).toBe(0);
  });

  it("accepts a raise when a commit in the range carries `Ratchet-Rebaseline: approved`", () => {
    writeRatchets({ ...BASE, maxLines: { "src/big.tsx": 950 } });
    commit("chore(lint): rebaseline ratchets\n\nRatchet-Rebaseline: approved");
    commit("feat: later work");

    expect(checkAgainstMain().status).toBe(0);
  });

  it("ignores the trailer when its value is not `approved`", () => {
    writeRatchets({ ...BASE, maxLines: { "src/big.tsx": 950 } });
    commit("chore(lint): rebaseline ratchets\n\nRatchet-Rebaseline: pending");

    expect(checkAgainstMain().status).toBe(1);
  });

  it.each([
    ["a missing section", JSON.stringify({ maxLines: {} }), "apiJsonCasts"],
    [
      "a non-integer cap",
      JSON.stringify({ maxLines: { "src/big.tsx": "900" }, apiJsonCasts: {} }),
      "src/big.tsx",
    ],
    [
      "a zero allowance",
      JSON.stringify({ maxLines: {}, apiJsonCasts: { "src/big.tsx": 0 } }),
      "src/big.tsx",
    ],
    ["broken JSON", '{ "maxLines": {', "not valid JSON"],
  ])(
    "explains a malformed ratchets.json (%s) instead of crashing",
    (_label, content, mentioned) => {
      writeRatchets(content);
      commit("chore: bad merge");

      const { status, output } = checkAgainstMain();

      expect(status).toBe(2);
      expect(output).toContain("eslint-rules/ratchets.json");
      expect(output).toContain(mentioned);
    },
  );

  it("ignores the phrase outside a trailer", () => {
    writeRatchets({ ...BASE, maxLines: { "src/big.tsx": 950 } });
    commit("feat: grow big.tsx (Ratchet-Rebaseline: approved)\n\nMore text below.");

    expect(checkAgainstMain().status).toBe(1);
  });
});
