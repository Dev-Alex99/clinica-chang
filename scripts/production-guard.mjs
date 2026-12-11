#!/usr/bin/env node
// @ts-check
/**
 * Local guard of the `production` branch, run by the hooks in `.githooks/` that
 * `pnpm setup:git` installs (`core.hooksPath`).
 *
 * Work happens on `develop`; deploying is merging `develop` into `production`. So:
 * - `pre-commit` / `pre-merge-commit`: no commit on `production` unless it concludes a merge of
 *   commits that are already in `develop`.
 * - `pre-push`: a push to `production` must be a fast-forward of the remote branch whose new
 *   first-parent commits are either in `develop` or merges of `develop` (never a deletion).
 *
 * "In develop" means reachable from the local `develop` or from `<remote>/develop`.
 *
 * Usage: node scripts/production-guard.mjs <pre-commit|pre-merge-commit|pre-push> [hook args]
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import process from "node:process";

const PRODUCTION = "production";
const DEVELOP = "develop";
const ZERO_SHA = /^0+$/;

/**
 * @param {readonly string[]} args
 * @returns {string | null} trimmed stdout, or null when git exits with an error
 */
function git(args) {
  try {
    return execFileSync("git", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch {
    return null;
  }
}

/** @param {string} ancestor @param {string} descendant */
function isAncestor(ancestor, descendant) {
  return git(["merge-base", "--is-ancestor", ancestor, descendant]) !== null;
}

/**
 * @param {string | undefined} remote
 * @returns {string[]} the commits that stand for `develop` here
 */
function developTips(remote) {
  const refs = [`refs/heads/${DEVELOP}`];
  if (remote !== undefined) refs.push(`refs/remotes/${remote}/${DEVELOP}`);
  return refs
    .map((ref) => git(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]))
    .filter((sha) => sha !== null);
}

/** @param {string} sha @param {readonly string[]} tips */
function inDevelop(sha, tips) {
  return tips.some((tip) => isAncestor(sha, tip));
}

/** @param {string} message */
function refuse(message) {
  process.stderr.write(
    `\n✖ ${message}\n  Work on a branch from \`${DEVELOP}\`; deploy by merging \`${DEVELOP}\` into \`${PRODUCTION}\`.\n\n`,
  );
  process.exit(1);
}

/**
 * The commits being merged: `MERGE_HEAD` when a conflicted merge is concluded with `git commit`;
 * during `pre-merge-commit` git has not written it yet and names them in `GITHEAD_<sha>` instead.
 * @returns {string[]}
 */
function mergeHeads() {
  const fromEnv = Object.keys(process.env)
    .filter((key) => key.startsWith("GITHEAD_"))
    .map((key) => key.slice("GITHEAD_".length));
  const mergeHeadPath = git(["rev-parse", "--git-path", "MERGE_HEAD"]);
  const fromFile =
    mergeHeadPath !== null && existsSync(mergeHeadPath)
      ? readFileSync(mergeHeadPath, "utf8")
          .split("\n")
          .map((line) => line.trim())
          .filter((line) => line !== "")
      : [];
  return [...fromEnv, ...fromFile];
}

function guardCommit() {
  if (git(["symbolic-ref", "--short", "--quiet", "HEAD"]) !== PRODUCTION) return;
  const heads = mergeHeads();
  if (heads.length === 0) {
    refuse(`Direct commits on \`${PRODUCTION}\` are not allowed.`);
  }
  const tips = developTips(undefined);
  if (!heads.every((sha) => inDevelop(sha, tips))) {
    refuse(`Only \`${DEVELOP}\` can be merged into \`${PRODUCTION}\`.`);
  }
}

/**
 * Every commit the push adds on the first-parent line of `production` must come from `develop`.
 * @param {string} localSha @param {string | null} remoteSha @param {readonly string[]} tips
 */
function onlyDevelopOnTop(localSha, remoteSha, tips) {
  const range = remoteSha === null ? [localSha] : [localSha, `^${remoteSha}`];
  const listing = git(["rev-list", "--first-parent", "--parents", ...range]);
  if (listing === null) return false;
  for (const line of listing.split("\n").filter((entry) => entry !== "")) {
    const [sha, , ...mergedParents] = line.split(" ");
    if (sha === undefined) return false;
    if (inDevelop(sha, tips)) return true;
    if (mergedParents.length === 0 || !mergedParents.every((parent) => inDevelop(parent, tips)))
      return false;
  }
  return true;
}

/** @param {string | undefined} remote */
function guardPush(remote) {
  const tips = developTips(remote);
  const updates = readFileSync(0, "utf8")
    .split("\n")
    .filter((line) => line.trim() !== "");
  for (const update of updates) {
    const [, localSha = "", remoteRef = "", remoteSha = ""] = update.split(" ");
    if (remoteRef !== `refs/heads/${PRODUCTION}`) continue;
    if (ZERO_SHA.test(localSha)) {
      refuse(`Deleting \`${PRODUCTION}\` is not allowed.`);
    }
    const knownRemote = ZERO_SHA.test(remoteSha) ? null : remoteSha;
    if (knownRemote !== null && !isAncestor(knownRemote, localSha)) {
      refuse(
        `Pushes to \`${PRODUCTION}\` must be a fast-forward (fetch first if the remote moved).`,
      );
    }
    if (!onlyDevelopOnTop(localSha, knownRemote, tips)) {
      refuse(
        `\`${PRODUCTION}\` only takes commits from \`${DEVELOP}\` (a fast-forward or a merge of \`${DEVELOP}\`).`,
      );
    }
  }
}

const [hook, remote] = process.argv.slice(2);
switch (hook) {
  case "pre-commit":
  case "pre-merge-commit":
    guardCommit();
    break;
  case "pre-push":
    guardPush(remote);
    break;
  default:
    process.stderr.write(`production-guard: unknown hook ${String(hook)}\n`);
    process.exit(1);
}
