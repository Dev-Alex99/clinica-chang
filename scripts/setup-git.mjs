#!/usr/bin/env node
// @ts-check
/**
 * One-time local git setup for this repository (`pnpm setup:git`).
 *
 * Registers the `ratchets` merge driver that `.gitattributes` assigns to
 * `eslint-rules/ratchets.json`. Linked worktrees share the repository config, so running it once
 * in any checkout covers all of them. Safe to run again.
 *
 * The driver path is relative: git runs merge drivers from the top of the worktree being merged,
 * so each worktree uses its own versioned `scripts/merge-ratchets.mjs`.
 */
import { execFileSync } from "node:child_process";
import process from "node:process";

/** @type {ReadonlyArray<readonly [string, string]>} */
const SETTINGS = [
  ["merge.ratchets.name", "lint ratchet caps: per-file minimum (scripts/merge-ratchets.mjs)"],
  ["merge.ratchets.driver", "node scripts/merge-ratchets.mjs %A %B"],
];

try {
  for (const [key, value] of SETTINGS) {
    execFileSync("git", ["config", "--local", key, value], { stdio: ["ignore", "ignore", "pipe"] });
  }
  process.stdout.write("Registered the `ratchets` merge driver for eslint-rules/ratchets.json.\n");
} catch (error) {
  process.stderr.write(`setup-git: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
