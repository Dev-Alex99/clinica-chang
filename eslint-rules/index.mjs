// @ts-check
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { maxLinesRatchet } from "./max-lines-ratchet.mjs";
import { noApiJsonCast } from "./no-api-json-cast.mjs";

/** Default cap for any file that is not in the legacy list. */
export const MAX_LINES = 600;

export const MAX_LINES_RULE = "clinica/max-lines-ratchet";
export const API_JSON_CAST_RULE = "clinica/no-api-json-cast";

/** Project source whose size is capped (root config files are left out). */
export const MAX_LINES_FILES = ["src/**", "e2e/**", "scripts/**", "eslint-rules/**"];

/** Application code that consumes API responses. */
export const API_JSON_CAST_FILES = ["src/**/*.{ts,tsx}"];

export const RATCHETS_FILE = path.join(import.meta.dirname, "ratchets.json");

/**
 * @typedef {{ maxLines: Record<string, number>, apiJsonCasts: Record<string, number> }} Ratchets
 */

/** @type {import("eslint").ESLint.Plugin} */
export const clinicaPlugin = {
  meta: { name: "clinica" },
  rules: {
    "max-lines-ratchet": maxLinesRatchet,
    "no-api-json-cast": noApiJsonCast,
  },
};

/**
 * @param {string} repoRoot
 * @returns {Ratchets}
 */
export function readRatchets(repoRoot) {
  /** @type {Ratchets} */
  const ratchets = JSON.parse(readFileSync(RATCHETS_FILE, "utf8"));
  const missing = [...Object.keys(ratchets.maxLines), ...Object.keys(ratchets.apiJsonCasts)].filter(
    (relativePath) => !existsSync(path.join(repoRoot, relativePath)),
  );
  if (missing.length > 0) {
    throw new Error(
      `eslint-rules/ratchets.json lists files that no longer exist: ${[...new Set(missing)].join(", ")}. ` +
        "Run `pnpm lint:ratchets` to prune them.",
    );
  }
  return ratchets;
}

/**
 * Flat-config entries for the debt ratchets.
 *
 * @param {Ratchets} ratchets
 * @returns {import("eslint").Linter.Config[]}
 */
export function ratchetConfig(ratchets) {
  return [
    {
      plugins: { clinica: clinicaPlugin },
    },
    {
      files: MAX_LINES_FILES,
      rules: {
        [MAX_LINES_RULE]: ["error", { max: MAX_LINES, legacy: ratchets.maxLines }],
      },
    },
    {
      files: API_JSON_CAST_FILES,
      rules: {
        [API_JSON_CAST_RULE]: ["error", { legacy: ratchets.apiJsonCasts }],
      },
    },
  ];
}
