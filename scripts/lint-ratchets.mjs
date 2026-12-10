#!/usr/bin/env node
// @ts-check
/**
 * Maintains `eslint-rules/ratchets.json`, the per-file legacy allowances for the lint ratchets.
 *
 *   pnpm lint:ratchets               Tighten: lower caps to the current measurements and drop
 *                                    entries that no longer need an exception. Never adds or raises.
 *   pnpm lint:ratchets --rebaseline  Record the current debt as the new allowances (adds and raises).
 *                                    Only for adopting the ratchet on an existing branch; the diff
 *                                    of ratchets.json must be reviewed like any other code change.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { spawnSync } from "node:child_process";
import { API_JSON_CAST_RULE, MAX_LINES, RATCHETS_FILE } from "../eslint-rules/index.mjs";
import { countLines } from "../eslint-rules/max-lines-ratchet.mjs";
import { relativeLintPath } from "../eslint-rules/ratchet-paths.mjs";
import { parseRatchets } from "../eslint-rules/ratchets-file.mjs";

/** @typedef {import("../eslint-rules/index.mjs").Ratchets} Ratchets */

const repoRoot = path.resolve(import.meta.dirname, "..");
/** Rule options with no legacy allowances, so every finding is reported and can be counted. */
const MEASURE_RULES = {
  [API_JSON_CAST_RULE]: ["error", { legacy: {} }],
};

const mode = process.argv.includes("--rebaseline") ? "rebaseline" : "tighten";

/**
 * @param {Record<string, number>} entries
 * @returns {Record<string, number>}
 */
function sortedEntries(entries) {
  return Object.fromEntries(Object.entries(entries).sort(([a], [b]) => a.localeCompare(b)));
}

/** @param {Ratchets} ratchets */
function writeRatchets(ratchets) {
  const sorted = {
    maxLines: sortedEntries(ratchets.maxLines),
    apiJsonCasts: sortedEntries(ratchets.apiJsonCasts),
  };
  writeFileSync(RATCHETS_FILE, `${JSON.stringify(sorted, null, 2)}\n`);
}

/**
 * @param {Record<string, number>} entries
 * @returns {Record<string, number>}
 */
function withoutMissingFiles(entries) {
  return Object.fromEntries(
    Object.entries(entries).filter(([relativePath]) => existsSync(path.join(repoRoot, relativePath))),
  );
}

/**
 * @param {unknown} value
 * @returns {value is ReadonlyArray<{ filePath: string, messages: ReadonlyArray<{ ruleId: string | null }> }>}
 */
function isLintResults(value) {
  return (
    Array.isArray(value) &&
    value.every(
      (result) =>
        typeof result === "object" &&
        result !== null &&
        typeof result.filePath === "string" &&
        Array.isArray(result.messages),
    )
  );
}

/**
 * Measures every linted file with the legacy allowances emptied, so each finding is counted.
 *
 * Runs ESLint through `pnpm exec`: `eslint-config-next` finds its plugins only on the `NODE_PATH`
 * that pnpm's `eslint` shim sets, so `node .../eslint.js` or the Node API cannot load the config.
 *
 * @returns {Ratchets}
 */
function measure() {
  const run = spawnSync(
    "pnpm",
    ["exec", "eslint", ".", "--format", "json", "--rule", JSON.stringify(MEASURE_RULES)],
    { cwd: repoRoot, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
  );
  // Exit code 1 only means findings were reported; anything else is a crash.
  if (run.status !== 0 && run.status !== 1) {
    process.stderr.write(run.stderr);
    throw new Error(`ESLint exited with status ${String(run.status)}`);
  }
  /** @type {unknown} */
  const parsed = JSON.parse(run.stdout);
  if (!isLintResults(parsed)) {
    throw new Error("Unexpected ESLint JSON output");
  }

  /** @type {Ratchets} */
  const measured = { maxLines: {}, apiJsonCasts: {} };
  for (const result of parsed) {
    const relativePath = relativeLintPath(repoRoot, result.filePath);
    const lines = countLines(readFileSync(result.filePath, "utf8"));
    if (lines > MAX_LINES) {
      measured.maxLines[relativePath] = lines;
    }
    const casts = result.messages.filter((message) => message.ruleId === API_JSON_CAST_RULE).length;
    if (casts > 0) {
      measured.apiJsonCasts[relativePath] = casts;
    }
  }
  return measured;
}

/**
 * Lowers each allowance to the measurement, dropping entries that are no longer needed.
 *
 * @param {Record<string, number>} current
 * @param {Record<string, number>} measured
 * @param {string} label
 * @returns {Record<string, number>}
 */
function tighten(current, measured, label) {
  /** @type {Record<string, number>} */
  const next = {};
  for (const [relativePath, allowance] of Object.entries(current)) {
    const actual = measured[relativePath];
    if (actual === undefined) {
      process.stdout.write(`${label}: ${relativePath} no longer needs an exception (removed)\n`);
      continue;
    }
    if (actual > allowance) {
      process.stderr.write(
        `${label}: ${relativePath} is at ${actual}, above its allowance ${allowance}; not raised (lint will fail)\n`,
      );
    } else if (actual < allowance) {
      process.stdout.write(`${label}: ${relativePath} ${allowance} -> ${actual}\n`);
    }
    next[relativePath] = Math.min(actual, allowance);
  }
  return next;
}

const stored = parseRatchets(readFileSync(RATCHETS_FILE, "utf8"));
// ESLint refuses to load the config while the list names deleted files, so prune them first.
writeRatchets({
  maxLines: withoutMissingFiles(stored.maxLines),
  apiJsonCasts: withoutMissingFiles(stored.apiJsonCasts),
});

const measured = measure();
if (mode === "rebaseline") {
  writeRatchets(measured);
  process.stdout.write(
    `Recorded ${Object.keys(measured.maxLines).length} oversized files and ` +
      `${Object.keys(measured.apiJsonCasts).length} files with API casts.\n`,
  );
} else {
  writeRatchets({
    maxLines: tighten(stored.maxLines, measured.maxLines, "max-lines"),
    apiJsonCasts: tighten(stored.apiJsonCasts, measured.apiJsonCasts, "api-json-casts"),
  });
}
