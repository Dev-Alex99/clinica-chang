#!/usr/bin/env node
// @ts-check
/**
 * Git merge driver for `eslint-rules/ratchets.json` (registered by `pnpm setup:git`).
 *
 *   node scripts/merge-ratchets.mjs <ours> <theirs>
 *
 * Git passes the two sides as temporary files (`%A %B`) and keeps whatever is left in `<ours>`.
 * Caps only go down, so the merge needs no ancestor:
 * - a file listed on both sides keeps the lower cap of the two;
 * - a file missing on either side is dropped: that side paid the debt (or never had it), and an
 *   absent entry means the default limit, which is lower than any recorded cap.
 * - a section one side lacks entirely (`rawDbImports`, `tinyText` or `nativeValidation` on a
 *   branch older than that
 *   ratchet) keeps
 *   the other side's entries.
 * The result therefore never holds a cap above either side. After the merge, `pnpm lint:ratchets`
 * lowers any cap that the merged code now undercuts.
 *
 * Exits 1 (git then reports a conflict and leaves `<ours>` untouched) when a side is not a valid
 * ratchets file.
 */
import { readFileSync, writeFileSync } from "node:fs";
import process from "node:process";
import { formatRatchets, parseRatchets, RATCHETS_PATH } from "../eslint-rules/ratchets-file.mjs";

/** @typedef {import("../eslint-rules/ratchets-file.mjs").Ratchets} Ratchets */

/**
 * @param {Record<string, number>} ours
 * @param {Record<string, number>} theirs
 * @returns {Record<string, number>}
 */
function lowerCaps(ours, theirs) {
  return Object.fromEntries(
    Object.entries(ours).flatMap(([file, cap]) => {
      const other = theirs[file];
      return other === undefined ? [] : [[file, Math.min(cap, other)]];
    }),
  );
}

/**
 * A side without the section predates that ratchet: it says nothing about its debt, so the
 * other side's list stands (dropping it would fail the lint for every legacy file).
 *
 * @param {Record<string, number> | undefined} ours
 * @param {Record<string, number> | undefined} theirs
 * @returns {Record<string, number> | undefined}
 */
function mergeOptionalSection(ours, theirs) {
  if (ours === undefined || theirs === undefined) return ours ?? theirs;
  return lowerCaps(ours, theirs);
}

function main() {
  const [oursPath, theirsPath] = process.argv.slice(2);
  if (oursPath === undefined || theirsPath === undefined) {
    throw new Error("Usage: node scripts/merge-ratchets.mjs <ours> <theirs>");
  }
  const ours = parseRatchets(readFileSync(oursPath, "utf8"), `${RATCHETS_PATH} (ours)`);
  const theirs = parseRatchets(readFileSync(theirsPath, "utf8"), `${RATCHETS_PATH} (theirs)`);

  /** @type {Ratchets} */
  const merged = {
    maxLines: lowerCaps(ours.maxLines, theirs.maxLines),
    apiJsonCasts: lowerCaps(ours.apiJsonCasts, theirs.apiJsonCasts),
  };
  const rawDbImports = mergeOptionalSection(ours.rawDbImports, theirs.rawDbImports);
  if (rawDbImports !== undefined) merged.rawDbImports = rawDbImports;
  const tinyText = mergeOptionalSection(ours.tinyText, theirs.tinyText);
  if (tinyText !== undefined) merged.tinyText = tinyText;
  const nativeValidation = mergeOptionalSection(ours.nativeValidation, theirs.nativeValidation);
  if (nativeValidation !== undefined) merged.nativeValidation = nativeValidation;
  writeFileSync(oursPath, formatRatchets(merged));
}

try {
  main();
} catch (error) {
  process.stderr.write(
    `merge-ratchets: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
}
