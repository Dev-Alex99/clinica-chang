#!/usr/bin/env node
// @ts-check
/**
 * One-time local git setup for this repository (`pnpm setup:git`).
 *
 * - Registers the `ratchets` merge driver that `.gitattributes` assigns to
 *   `eslint-rules/ratchets.json`.
 * - Points `core.hooksPath` at the versioned `.githooks/`, which guard `production`
 *   (scripts/production-guard.mjs): no direct commits, and pushes only as a fast-forward or a
 *   merge of `develop`.
 * - Points `blame.ignoreRevsFile` at `.git-blame-ignore-revs`, so `git blame` skips the
 *   whole-repo reformat commits listed there (env/04).
 *
 * Linked worktrees share the repository config, so running it once in any checkout covers all of
 * them. Safe to run again. Both paths are relative: git runs merge drivers and hooks from the top
 * of the worktree, so each worktree uses its own versioned scripts.
 */
import { execFileSync } from "node:child_process";
import process from "node:process";

/** @type {ReadonlyArray<readonly [string, string]>} */
const SETTINGS = [
  ["merge.ratchets.name", "lint ratchet caps: per-file minimum (scripts/merge-ratchets.mjs)"],
  ["merge.ratchets.driver", "node scripts/merge-ratchets.mjs %A %B"],
  ["core.hooksPath", ".githooks"],
  // `:(optional)` keeps blame working on commits from before the file existed.
  ["blame.ignoreRevsFile", ":(optional).git-blame-ignore-revs"],
];

try {
  for (const [key, value] of SETTINGS) {
    execFileSync("git", ["config", "--local", key, value], { stdio: ["ignore", "ignore", "pipe"] });
  }
  process.stdout.write(
    "Registered the `ratchets` merge driver for eslint-rules/ratchets.json and the `production` guard hooks (.githooks/), and pointed blame at .git-blame-ignore-revs.\n",
  );
} catch (error) {
  process.stderr.write(`setup-git: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
