import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const repoRoot = path.resolve(__dirname, "..");

/** Git with no user or system config, so the developer's own settings cannot change the outcome. */
const gitEnv: NodeJS.ProcessEnv = {
  ...process.env,
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_AUTHOR_NAME: "Test",
  GIT_AUTHOR_EMAIL: "test@example.com",
  GIT_COMMITTER_NAME: "Test",
  GIT_COMMITTER_EMAIL: "test@example.com",
};

let sandbox: string;
let clone: string;
let remote: string;

function run(
  cwd: string,
  command: string,
  args: readonly string[],
): { status: number | null; output: string } {
  const result = spawnSync(command, args, { cwd, encoding: "utf8", env: gitEnv });
  return { status: result.status, output: `${result.stdout}${result.stderr}` };
}

function git(...args: string[]): { status: number | null; output: string } {
  return run(clone, "git", args);
}

/** Runs git and fails the test with git's own output when it does not succeed. */
function gitOk(...args: string[]): string {
  const result = git(...args);
  expect(result.status, result.output).toBe(0);
  return result.output;
}

function commitFile(name: string): { status: number | null; output: string } {
  writeFileSync(path.join(clone, name), `${name}\n`);
  gitOk("add", name);
  return git("commit", "-m", `chore: add ${name}`);
}

function head(): string {
  return gitOk("rev-parse", "HEAD").trim();
}

beforeEach(() => {
  sandbox = mkdtempSync(path.join(tmpdir(), "setup-git-"));
  remote = path.join(sandbox, "remote.git");
  clone = path.join(sandbox, "clone");
  expect(run(sandbox, "git", ["init", "--bare", "-b", "develop", remote]).status).toBe(0);
  mkdirSync(clone);
  gitOk("init", "-b", "develop");
  cpSync(path.join(repoRoot, ".githooks"), path.join(clone, ".githooks"), { recursive: true });
  cpSync(path.join(repoRoot, "scripts"), path.join(clone, "scripts"), {
    recursive: true,
    filter: (source) => !source.endsWith(".test.ts"),
  });
  gitOk("add", ".");
  gitOk("commit", "-m", "chore: initial");
  gitOk("remote", "add", "origin", remote);
  gitOk("push", "origin", "develop");
  gitOk("branch", "production");
  gitOk("push", "origin", "production");
  const setup = run(clone, "node", ["scripts/setup-git.mjs"]);
  expect(setup.status, setup.output).toBe(0);
});

afterEach(() => {
  rmSync(sandbox, { recursive: true, force: true });
});

describe("pnpm setup:git: blame skips the reformat commits", () => {
  it("attributes a reformatted line to the commit before the one listed in .git-blame-ignore-revs", () => {
    writeFileSync(path.join(clone, "code.ts"), "const a=1\n");
    gitOk("add", "code.ts");
    gitOk("commit", "-m", "feat: add code");
    const original = head();
    writeFileSync(path.join(clone, "code.ts"), "const a = 1;\n");
    gitOk("commit", "-am", "style: reformat");
    writeFileSync(path.join(clone, ".git-blame-ignore-revs"), `# style: reformat\n${head()}\n`);
    gitOk("add", ".git-blame-ignore-revs");
    gitOk("commit", "-m", "chore: ignore the reformat in blame");

    // The porcelain header starts with the commit the line is attributed to.
    expect(gitOk("blame", "--porcelain", "code.ts").split(" ")[0]).toBe(original);
  });

  it("keeps blame working on a commit without .git-blame-ignore-revs", () => {
    expect(git("blame", "scripts/setup-git.mjs").status).toBe(0);
  });
});

describe("pnpm setup:git: protection of production", () => {
  it("refuses a direct commit on production and keeps it on develop", () => {
    gitOk("switch", "production");
    const before = head();

    const commit = commitFile("hotfix.txt");

    expect(commit.status).not.toBe(0);
    expect(commit.output).toContain("Direct commits on `production` are not allowed");
    expect(head()).toBe(before);

    gitOk("switch", "develop");
    expect(commitFile("feature.txt").status).toBe(0);
  });

  it("lets develop be merged into production and pushed", () => {
    expect(commitFile("feature.txt").status).toBe(0);
    gitOk("switch", "production");
    // Production already diverged once (an earlier deploy merge), so this deploy needs a merge commit.
    gitOk("commit", "--allow-empty", "--no-verify", "-m", "chore: old production-only commit");
    gitOk("push", "--no-verify", "origin", "production");

    gitOk("merge", "--no-ff", "--no-edit", "develop");
    gitOk("push", "origin", "production");
  });

  it("lets a conflicted merge of develop be concluded with git commit on production", () => {
    writeFileSync(path.join(clone, "shared.txt"), "develop\n");
    gitOk("add", "shared.txt");
    gitOk("commit", "-m", "feat: develop side");
    gitOk("switch", "production");
    writeFileSync(path.join(clone, "shared.txt"), "production\n");
    gitOk("add", "shared.txt");
    gitOk("commit", "--no-verify", "-m", "fix: production side");

    expect(git("merge", "--no-ff", "--no-edit", "develop").status).not.toBe(0);
    writeFileSync(path.join(clone, "shared.txt"), "resolved\n");
    gitOk("add", "shared.txt");

    gitOk("commit", "--no-edit");
  });

  it("lets production fast-forward to develop", () => {
    expect(commitFile("feature.txt").status).toBe(0);
    gitOk("push", "origin", "develop");
    gitOk("switch", "production");
    gitOk("merge", "--ff-only", "develop");

    gitOk("push", "origin", "production");
  });

  it("refuses to merge a branch that is not in develop into production", () => {
    gitOk("switch", "-c", "feature/x");
    expect(commitFile("feature.txt").status).toBe(0);
    gitOk("switch", "production");
    gitOk("commit", "--allow-empty", "--no-verify", "-m", "chore: diverge");
    const before = head();

    const merge = git("merge", "--no-ff", "--no-edit", "feature/x");

    expect(merge.status).not.toBe(0);
    expect(merge.output).toContain("Only `develop` can be merged into `production`");
    gitOk("merge", "--abort");
    expect(head()).toBe(before);
  });

  it("refuses to push to production a commit made outside develop", () => {
    gitOk("switch", "production");
    gitOk("commit", "--allow-empty", "--no-verify", "-m", "fix: bypassed the commit hook");

    const push = git("push", "origin", "production");

    expect(push.status).not.toBe(0);
    expect(push.output).toContain("only takes commits from `develop`");
  });

  it("refuses a forced push that rewrites production", () => {
    expect(commitFile("feature.txt").status).toBe(0);
    gitOk("push", "origin", "develop");
    gitOk("switch", "production");
    gitOk("merge", "--ff-only", "develop");
    gitOk("push", "origin", "production");
    gitOk("reset", "--hard", "HEAD~1");

    const push = git("push", "--force", "origin", "production");

    expect(push.status).not.toBe(0);
    expect(push.output).toContain("must be a fast-forward");
  });

  it("refuses to delete production on the remote", () => {
    const push = git("push", "origin", "--delete", "production");

    expect(push.status).not.toBe(0);
    expect(push.output).toContain("Deleting `production` is not allowed");
    expect(run(remote, "git", ["rev-parse", "--verify", "refs/heads/production"]).status).toBe(0);
  });

  it("leaves pushes to other branches alone", () => {
    gitOk("switch", "-c", "feature/x");
    expect(commitFile("feature.txt").status).toBe(0);

    gitOk("push", "origin", "feature/x");
  });
});
