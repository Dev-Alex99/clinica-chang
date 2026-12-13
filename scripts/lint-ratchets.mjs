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
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { spawnSync } from "node:child_process";
import {
  API_JSON_CAST_RULE,
  MAX_LINES_RULE,
  NATIVE_VALIDATION_RULE,
  RADIUS_SCALE_RULE,
  RAW_DB_IMPORT_RULE,
  RATCHETS_FILE,
  RATCHETS_MEASURE_ENV,
  TINY_TEXT_RULE,
} from "../eslint-rules/index.mjs";
import { countLines } from "../eslint-rules/max-lines-ratchet.mjs";
import { relativeLintPath } from "../eslint-rules/ratchet-paths.mjs";
import { formatRatchets, parseRatchets } from "../eslint-rules/ratchets-file.mjs";

/** @typedef {import("../eslint-rules/index.mjs").Ratchets} Ratchets */

const repoRoot = path.resolve(import.meta.dirname, "..");

const mode = process.argv.includes("--rebaseline") ? "rebaseline" : "tighten";

/** @param {Ratchets} ratchets */
function writeRatchets(ratchets) {
  writeFileSync(RATCHETS_FILE, formatRatchets(ratchets));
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
 * Only what the lint itself reports is recorded, so files outside a rule's scope (for example
 * casts in `e2e/` or `scripts/`) never get an allowance.
 *
 * Runs ESLint through `pnpm exec`: `eslint-config-next` finds its plugins only on the `NODE_PATH`
 * that pnpm's `eslint` shim sets, so `node .../eslint.js` or the Node API cannot load the config.
 *
 * @returns {Ratchets}
 */
function measure() {
  const run = spawnSync("pnpm", ["exec", "eslint", ".", "--format", "json"], {
    cwd: repoRoot,
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    env: { ...process.env, [RATCHETS_MEASURE_ENV]: "1" },
  });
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
  const measured = {
    maxLines: {},
    apiJsonCasts: {},
    rawDbImports: {},
    tinyText: {},
    nativeValidation: {},
    offScaleRadius: {},
  };
  for (const result of parsed) {
    const relativePath = relativeLintPath(repoRoot, result.filePath);
    if (result.messages.some((message) => message.ruleId === MAX_LINES_RULE)) {
      measured.maxLines[relativePath] = countLines(readFileSync(result.filePath, "utf8"));
    }
    const casts = result.messages.filter((message) => message.ruleId === API_JSON_CAST_RULE).length;
    if (casts > 0) {
      measured.apiJsonCasts[relativePath] = casts;
    }
    const rawImports = result.messages.filter(
      (message) => message.ruleId === RAW_DB_IMPORT_RULE,
    ).length;
    if (rawImports > 0) {
      measured.rawDbImports[relativePath] = rawImports;
    }
    const tinyText = result.messages.filter((message) => message.ruleId === TINY_TEXT_RULE).length;
    if (tinyText > 0) {
      measured.tinyText[relativePath] = tinyText;
    }
    const nativeForms = result.messages.filter(
      (message) => message.ruleId === NATIVE_VALIDATION_RULE,
    ).length;
    if (nativeForms > 0) {
      measured.nativeValidation[relativePath] = nativeForms;
    }
    const radii = result.messages.filter((message) => message.ruleId === RADIUS_SCALE_RULE).length;
    if (radii > 0) {
      measured.offScaleRadius[relativePath] = radii;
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
// Measuring does not load the recorded list, so entries for deleted files cannot break it;
// `tighten` drops them because deleted files are never measured.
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
    // A ratchet not adopted yet starts from today's debt; once recorded it can only shrink.
    rawDbImports:
      stored.rawDbImports === undefined
        ? measured.rawDbImports
        : tighten(stored.rawDbImports, measured.rawDbImports, "raw-db-imports"),
    tinyText:
      stored.tinyText === undefined
        ? measured.tinyText
        : tighten(stored.tinyText, measured.tinyText, "tiny-text"),
    nativeValidation:
      stored.nativeValidation === undefined
        ? measured.nativeValidation
        : tighten(stored.nativeValidation, measured.nativeValidation, "native-validation"),
    offScaleRadius:
      stored.offScaleRadius === undefined
        ? measured.offScaleRadius
        : tighten(stored.offScaleRadius, measured.offScaleRadius, "off-scale-radius"),
  });
}
