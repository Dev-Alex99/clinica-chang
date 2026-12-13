// @ts-check
import { z } from "zod";

/** Repo-relative path of the legacy allowances for the lint ratchets. */
export const RATCHETS_PATH = "eslint-rules/ratchets.json";

const allowances = z.record(z.string().min(1), z.number().int().min(1));

const ratchetsSchema = z
  .object({
    maxLines: allowances,
    apiJsonCasts: allowances,
    // Optional: absent means "not adopted yet" (a branch older than the ratchet), not "no debt".
    rawDbImports: allowances.optional(),
    tinyText: allowances.optional(),
    nativeValidation: allowances.optional(),
    offScaleRadius: allowances.optional(),
  })
  .strict();

/** @typedef {z.infer<typeof ratchetsSchema>} Ratchets */

/**
 * Parses and validates the contents of `ratchets.json`, so a bad merge fails with a message
 * that names the broken entry instead of crashing the ESLint config.
 *
 * @param {string} text
 * @param {string} source where the text came from, for the error message
 * @returns {Ratchets}
 */
export function parseRatchets(text, source = RATCHETS_PATH) {
  /** @type {unknown} */
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error(`${source} is not valid JSON.`);
  }
  const result = ratchetsSchema.safeParse(json);
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `${issue.path.length > 0 ? issue.path.join(".") : "(root)"}: ${issue.message}`,
    );
    throw new Error(
      `${source} must be { maxLines, apiJsonCasts, rawDbImports?, tinyText?, nativeValidation?, offScaleRadius? } mapping file paths to integers >= 1. ${problems.join("; ")}`,
    );
  }
  return result.data;
}

/**
 * @param {Record<string, number>} entries
 * @returns {Record<string, number>}
 */
function sortedEntries(entries) {
  return Object.fromEntries(Object.entries(entries).sort(([a], [b]) => a.localeCompare(b)));
}

/**
 * Serializes ratchets the way they are committed: entries sorted by path, two-space JSON,
 * trailing newline. Every writer uses it so diffs and merges stay line-oriented.
 *
 * @param {Ratchets} ratchets
 * @returns {string}
 */
export function formatRatchets(ratchets) {
  const sorted = {
    maxLines: sortedEntries(ratchets.maxLines),
    apiJsonCasts: sortedEntries(ratchets.apiJsonCasts),
    ...(ratchets.rawDbImports === undefined
      ? {}
      : { rawDbImports: sortedEntries(ratchets.rawDbImports) }),
    ...(ratchets.tinyText === undefined ? {} : { tinyText: sortedEntries(ratchets.tinyText) }),
    ...(ratchets.nativeValidation === undefined
      ? {}
      : { nativeValidation: sortedEntries(ratchets.nativeValidation) }),
    ...(ratchets.offScaleRadius === undefined
      ? {}
      : { offScaleRadius: sortedEntries(ratchets.offScaleRadius) }),
  };
  return `${JSON.stringify(sorted, null, 2)}\n`;
}
