import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const script = path.resolve(__dirname, "check-headroom.mjs");

let repo: string;

function git(...args: string[]): void {
  const run = spawnSync("git", args, { cwd: repo, encoding: "utf8" });
  if (run.status !== 0) throw new Error(`git ${args.join(" ")}: ${run.stderr}`);
}

function writeLines(relativePath: string, count: number): void {
  const file = path.join(repo, relativePath);
  mkdirSync(path.dirname(file), { recursive: true });
  writeFileSync(
    file,
    Array.from(
      { length: count },
      (_, index) => `export const line${String(index)} = ${String(index)};\n`,
    ).join(""),
  );
}

function checkHeadroom(env: Record<string, string> = {}): {
  status: number | null;
  output: string;
} {
  const run = spawnSync("node", [script], {
    cwd: repo,
    encoding: "utf8",
    env: { ...process.env, ...env },
  });
  return { status: run.status, output: `${run.stdout}${run.stderr}` };
}

beforeEach(() => {
  repo = mkdtempSync(path.join(tmpdir(), "headroom-"));
  git("init", "-q", "-b", "develop");
  git("config", "user.email", "test@example.invalid");
  git("config", "user.name", "Test");
  writeFileSync(
    path.join(repo, "ratchets.json"),
    `${JSON.stringify({ maxLines: { "src/legacy.ts": 900 }, apiJsonCasts: {} })}\n`,
  );
  writeLines("src/near-cap.ts", 550);
  writeLines("src/small.ts", 100);
  writeLines("src/legacy.ts", 900);
  git("add", ".");
  git("commit", "-q", "-m", "base");
  git("checkout", "-q", "-b", "feature");
});

afterEach(() => {
  rmSync(repo, { recursive: true, force: true });
});

describe("headroom check", () => {
  it("fails when the branch grows a file past the headroom limit, naming the file", () => {
    writeLines("src/near-cap.ts", 571);

    const { status, output } = checkHeadroom({ CLINICA_RATCHETS_FILE: "ratchets.json" });

    expect(status).toBe(1);
    expect(output).toContain("src/near-cap.ts");
    expect(output).toContain("571");
    expect(output).toContain("560");
  });

  it("fails for a new file past the limit, uncommitted ones too", () => {
    writeLines("src/new-module.ts", 565);

    expect(checkHeadroom({ CLINICA_RATCHETS_FILE: "ratchets.json" }).status).toBe(1);
  });

  it("passes when the branch stays under the limit, does not grow the file, or touches a legacy file", () => {
    writeLines("src/near-cap.ts", 560);
    writeLines("src/small.ts", 300);
    writeLines("src/legacy.ts", 905);
    git("add", ".");
    git("commit", "-q", "-m", "grow within headroom");

    expect(checkHeadroom({ CLINICA_RATCHETS_FILE: "ratchets.json" }).status).toBe(0);
  });

  it("leaves alone a file that was already past the limit and did not grow", () => {
    git("checkout", "-q", "develop");
    writeLines("src/near-cap.ts", 590);
    git("commit", "-q", "-am", "integration grew it");
    git("checkout", "-q", "-b", "other");
    writeLines("src/near-cap.ts", 585);

    expect(checkHeadroom({ CLINICA_RATCHETS_FILE: "ratchets.json" }).status).toBe(0);
  });

  it("measures growth from a reformat commit listed in .git-blame-ignore-revs, not from the merge-base", () => {
    writeLines("src/near-cap.ts", 575);
    git("add", ".");
    git("commit", "-q", "-m", "style: reformat");
    const reformat = spawnSync("git", ["rev-parse", "HEAD"], {
      cwd: repo,
      encoding: "utf8",
    }).stdout.trim();
    writeFileSync(path.join(repo, ".git-blame-ignore-revs"), `# style: reformat\n${reformat}\n`);
    git("add", ".");
    git("commit", "-q", "-m", "chore: ignore the reformat in blame");

    expect(checkHeadroom({ CLINICA_RATCHETS_FILE: "ratchets.json" }).status).toBe(0);

    writeLines("src/near-cap.ts", 576);
    const grown = checkHeadroom({ CLINICA_RATCHETS_FILE: "ratchets.json" });

    expect(grown.status).toBe(1);
    expect(grown.output).toContain("src/near-cap.ts");
  });

  it("ignores a listed revision that is already in the base branch or unknown", () => {
    git("checkout", "-q", "develop");
    writeLines("src/small.ts", 101);
    git("commit", "-q", "-am", "style: reformat on develop");
    const onBase = spawnSync("git", ["rev-parse", "HEAD"], {
      cwd: repo,
      encoding: "utf8",
    }).stdout.trim();
    git("checkout", "-q", "-b", "after-reformat");
    writeFileSync(path.join(repo, ".git-blame-ignore-revs"), `${onBase}\n${"0".repeat(40)}\n`);
    writeLines("src/near-cap.ts", 571);

    const { status, output } = checkHeadroom({ CLINICA_RATCHETS_FILE: "ratchets.json" });

    expect(status).toBe(1);
    expect(output).toContain("src/near-cap.ts grew to 571 lines");
  });

  it("compares with the base branch the environment names, and skips when it does not exist", () => {
    writeLines("src/near-cap.ts", 571);

    const skipped = checkHeadroom({
      CLINICA_RATCHETS_FILE: "ratchets.json",
      CLINICA_HEADROOM_BASE: "integ/missing",
    });

    expect(skipped.status).toBe(0);
    expect(skipped.output).toContain("integ/missing");
  });
});
