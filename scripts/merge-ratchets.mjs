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
 * - a section one side lacks entirely (a branch older than that ratchet) keeps the other side's
 *   entries.
 * The result therefore never holds a cap above either side. After the merge, `pnpm lint:ratchets`
 * lowers any cap that the merged code now undercuts.
 *
 * Git runs the driver from the working tree as it was before the merge, that is, ours. When the
 * incoming branch adds a new ratchet section, this copy of the driver has never heard of it, so it
 * merges every section by the same rule instead of validating against the known ones: the strict
 * check is `parseRatchets` in the merged ESLint config (2026-12-12, the 06/02 merge).
 *
 * Exits 1 (git then reports a conflict and leaves `<ours>` untouched) when a side is not an
 * object of sections mapping file paths to integers >= 1.
 */
import { readFileSync, writeFileSync } from "node:fs";
import process from "node:process";
import { z } from "zod";
import { RATCHETS_PATH } from "../eslint-rules/ratchets-file.mjs";

const sectionsSchema = z.record(
  z.string().min(1),
  z.record(z.string().min(1), z.number().int().min(1)),
);

/** @typedef {z.infer<typeof sectionsSchema>} Sections */

/**
 * @param {string} file
 * @param {string} side
 * @returns {Sections}
 */
function readSections(file, side) {
  const source = `${RATCHETS_PATH} (${side})`;
  /** @type {unknown} */
  let json;
  try {
    json = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new Error(`${source} is not valid JSON.`);
  }
  const result = sectionsSchema.safeParse(json);
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `${issue.path.length > 0 ? issue.path.join(".") : "(root)"}: ${issue.message}`,
    );
    throw new Error(
      `${source} must map each section to file paths with integers >= 1. ${problems.join("; ")}`,
    );
  }
  return result.data;
}

/**
 * @param {Record<string, number>} ours
 * @param {Record<string, number>} theirs
 * @returns {Record<string, number>}
 */
function lowerCaps(ours, theirs) {
  return Object.fromEntries(
    Object.entries(ours)
      .flatMap(([file, cap]) => {
        const other = theirs[file];
        return other === undefined ? [] : [[file, Math.min(cap, other)]];
      })
      .sort(([a], [b]) => String(a).localeCompare(String(b))),
  );
}

function main() {
  const [oursPath, theirsPath] = process.argv.slice(2);
  if (oursPath === undefined || theirsPath === undefined) {
    throw new Error("Usage: node scripts/merge-ratchets.mjs <ours> <theirs>");
  }
  const ours = readSections(oursPath, "ours");
  const theirs = readSections(theirsPath, "theirs");

  // Ours' section order first (the committed order), then sections only theirs has.
  const names = [...new Set([...Object.keys(ours), ...Object.keys(theirs)])];
  /** @type {Sections} */
  const merged = Object.fromEntries(
    names.map((name) => {
      const mine = ours[name];
      const other = theirs[name];
      if (mine === undefined || other === undefined) {
        const only = mine ?? other ?? {};
        return [name, lowerCaps(only, only)];
      }
      return [name, lowerCaps(mine, other)];
    }),
  );
  writeFileSync(oursPath, `${JSON.stringify(merged, null, 2)}\n`);
}

try {
  main();
} catch (error) {
  process.stderr.write(
    `merge-ratchets: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 1;
}
