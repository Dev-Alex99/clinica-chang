#!/usr/bin/env node
// @ts-check
/**
 * `pnpm lint` (after ESLint): the headroom check (env/03). A file this branch grew, compared with its
 * merge-base with the integration branch, fails once it ends above {@link HEADROOM_LIMIT} lines
 * (the 600-line cap minus {@link HEADROOM_MARGIN}). Two branches that each stop just under the cap
 * otherwise cross it only when they are merged, and the split falls to whoever merges. Legacy files
 * are left to `clinica/max-lines-ratchet`, which already forbids them to grow.
 *
 * The integration branch is `develop`, or `CLINICA_HEADROOM_BASE` (also tried as `origin/<name>`);
 * when neither exists the check says so and passes.
 *
 * A whole-repo reformat (env/04) is listed in `.git-blame-ignore-revs`. While such a commit is on
 * this branch and not yet in the integration branch, a file's size right after it also counts as
 * its base: the reformat alone never fails the check, but growth on top of it does.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { MAX_LINES } from "../eslint-rules/index.mjs";
import { countLines } from "../eslint-rules/max-lines-ratchet.mjs";
import { parseRatchets, RATCHETS_PATH } from "../eslint-rules/ratchets-file.mjs";

export const HEADROOM_MARGIN = 40;
export const HEADROOM_LIMIT = MAX_LINES - HEADROOM_MARGIN;

/** The capped source the lint measures (`MAX_LINES_FILES` of the ESLint config), as file paths. */
const CAPPED_FILE = /^(src|e2e|scripts|eslint-rules)\/.+\.(?:[cm]?[jt]sx?)$/;

const root = process.cwd();

/** Reformat commits that `git blame` skips (env/04), read by {@link reformatsOnBranch}. */
const IGNORE_REVS_FILE = ".git-blame-ignore-revs";

/**
 * @param {readonly string[]} args
 * @returns {{ ok: boolean; stdout: string }}
 */
function git(args) {
  const run = spawnSync("git", args, { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return { ok: run.status === 0, stdout: run.stdout };
}

/** @param {string} stdout */
function pathsOf(stdout) {
  return stdout.split("\n").filter((line) => line.length > 0);
}

/**
 * @param {string} base
 * @returns {string | null}
 */
function resolveBase(base) {
  for (const candidate of [base, `origin/${base}`]) {
    if (git(["rev-parse", "--verify", "--quiet", `${candidate}^{commit}`]).ok) return candidate;
  }
  return null;
}

/**
 * The reformat commits listed in {@link IGNORE_REVS_FILE} that this branch has and `base` lacks.
 *
 * @param {string} base
 * @returns {string[]}
 */
function reformatsOnBranch(base) {
  const listPath = path.join(root, IGNORE_REVS_FILE);
  if (!existsSync(listPath)) return [];
  return readFileSync(listPath, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"))
    .filter(
      (rev) =>
        git(["merge-base", "--is-ancestor", rev, "HEAD"]).ok &&
        !git(["merge-base", "--is-ancestor", rev, base]).ok,
    );
}

/**
 * @param {string} commit
 * @param {string} file
 * @returns {number} the file's line count at `commit`, 0 when it did not exist there
 */
function linesAt(commit, file) {
  const shown = git(["show", `${commit}:${file}`]);
  return shown.ok ? countLines(shown.stdout) : 0;
}

function main() {
  const baseName = process.env.CLINICA_HEADROOM_BASE?.trim() || "develop";
  const base = resolveBase(baseName);
  if (base === null) {
    process.stdout.write(`headroom: no branch ${baseName} to compare with; skipped.\n`);
    return;
  }
  const mergeBase = git(["merge-base", "HEAD", base]);
  if (!mergeBase.ok) {
    process.stdout.write(`headroom: no merge-base with ${base}; skipped.\n`);
    return;
  }
  const baseCommit = mergeBase.stdout.trim();
  const baselines = [baseCommit, ...reformatsOnBranch(base)];
  const ratchetsPath = path.resolve(root, process.env.CLINICA_RATCHETS_FILE ?? RATCHETS_PATH);
  const legacy = parseRatchets(readFileSync(ratchetsPath, "utf8"), ratchetsPath).maxLines;

  const changed = new Set([
    ...pathsOf(git(["diff", "--name-only", "--diff-filter=AMR", baseCommit]).stdout),
    ...pathsOf(git(["ls-files", "--others", "--exclude-standard"]).stdout),
  ]);
  const findings = [];
  for (const file of [...changed].sort()) {
    if (!CAPPED_FILE.test(file) || legacy[file] !== undefined || !existsSync(path.join(root, file)))
      continue;
    const lines = countLines(readFileSync(path.join(root, file), "utf8"));
    if (lines <= HEADROOM_LIMIT) continue;
    const baseLines = Math.max(...baselines.map((commit) => linesAt(commit, file)));
    if (lines > baseLines) findings.push({ file, lines, baseLines });
  }
  if (findings.length === 0) return;

  for (const { file, lines, baseLines } of findings) {
    process.stderr.write(
      `headroom: ${file} grew to ${String(lines)} lines on this branch (${String(baseLines)} at the merge-base with ${base}${baselines.length > 1 ? " or after a reformat" : ""}); ` +
        `the limit is ${String(HEADROOM_LIMIT)} (the ${String(MAX_LINES)}-line cap minus ${String(HEADROOM_MARGIN)}).\n`,
    );
  }
  process.stderr.write(
    "headroom: extract a module now, so merging with another branch does not push the file over the cap.\n",
  );
  process.exitCode = 1;
}

main();
