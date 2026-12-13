#!/usr/bin/env node
// @ts-check
/**
 * CI guard for `eslint-rules/ratchets.json`: the lint ratchet caps may only go down.
 *
 *   node scripts/check-ratchet-caps.mjs --base <ref>
 *
 * Compares the working tree's `ratchets.json` with the one at the merge-base of `<ref>` and
 * `HEAD`. It fails when any cap is higher, or when a file has an allowance it did not have
 * there, unless a commit in `<merge-base>..HEAD` carries the git trailer
 * `Ratchet-Rebaseline: approved` (only the chief of staff adds it, for a reviewed rebaseline).
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";
import { parseRatchets, RATCHETS_PATH } from "../eslint-rules/ratchets-file.mjs";

const APPROVAL_TRAILER = "Ratchet-Rebaseline";
const APPROVAL_VALUE = "approved";

/** @typedef {import("../eslint-rules/ratchets-file.mjs").Ratchets} Ratchets */

/** @param {ReadonlyArray<string>} args */
function git(...args) {
  return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

/**
 * @param {Record<string, number>} base
 * @param {Record<string, number>} head
 * @param {string} label
 * @returns {string[]}
 */
function raisedCaps(base, head, label) {
  return Object.entries(head).flatMap(([file, cap]) => {
    const before = base[file];
    if (before === undefined) return [`${label}: ${file} gained an allowance of ${cap}`];
    return cap > before ? [`${label}: ${file} ${before} -> ${cap}`] : [];
  });
}

function main() {
  const baseIndex = process.argv.indexOf("--base");
  const baseRef = baseIndex === -1 ? undefined : process.argv[baseIndex + 1];
  if (baseRef === undefined || baseRef.length === 0) {
    throw new Error("Usage: node scripts/check-ratchet-caps.mjs --base <ref>");
  }

  const repoRoot = git("rev-parse", "--show-toplevel").trim();
  const mergeBase = git("merge-base", baseRef, "HEAD").trim();

  /** @type {Ratchets} */
  let base = { maxLines: {}, apiJsonCasts: {} };
  const existsAtBase =
    git("ls-tree", "--name-only", mergeBase, "--", RATCHETS_PATH).trim().length > 0;
  if (existsAtBase) {
    base = parseRatchets(
      git("show", `${mergeBase}:${RATCHETS_PATH}`),
      `${RATCHETS_PATH} at ${mergeBase.slice(0, 12)}`,
    );
  }
  const head = parseRatchets(
    readFileSync(path.join(repoRoot, RATCHETS_PATH), "utf8"),
    RATCHETS_PATH,
  );

  const raised = [
    ...raisedCaps(base.maxLines, head.maxLines, "maxLines"),
    ...raisedCaps(base.apiJsonCasts, head.apiJsonCasts, "apiJsonCasts"),
    // Compared only once the base has adopted the ratchet: the adopting branch records today's debt.
    ...(base.rawDbImports === undefined
      ? []
      : raisedCaps(base.rawDbImports, head.rawDbImports ?? {}, "rawDbImports")),
    ...(base.tinyText === undefined
      ? []
      : raisedCaps(base.tinyText, head.tinyText ?? {}, "tinyText")),
    ...(base.nativeValidation === undefined
      ? []
      : raisedCaps(base.nativeValidation, head.nativeValidation ?? {}, "nativeValidation")),
    ...(base.offScaleRadius === undefined
      ? []
      : raisedCaps(base.offScaleRadius, head.offScaleRadius ?? {}, "offScaleRadius")),
  ];
  if (raised.length === 0) {
    process.stdout.write("Ratchet caps: none raised.\n");
    return;
  }

  const approvals = git(
    "log",
    `--format=%(trailers:key=${APPROVAL_TRAILER},valueonly,separator=%x0A)`,
    `${mergeBase}..HEAD`,
  )
    .split("\n")
    .map((value) => value.trim());
  if (approvals.includes(APPROVAL_VALUE)) {
    process.stdout.write(
      `Ratchet caps raised with an approved rebaseline (${APPROVAL_TRAILER}: ${APPROVAL_VALUE}):\n` +
        `${raised.map((line) => `  ${line}`).join("\n")}\n`,
    );
    return;
  }

  process.stderr.write(
    "Lint ratchet caps may only go down, but this branch raises them:\n" +
      `${raised.map((line) => `  ${line}`).join("\n")}\n` +
      "Shrink the code instead (see CODING_STANDARDS.md §2.4). A reviewed rebaseline needs a commit " +
      `with the trailer \`${APPROVAL_TRAILER}: ${APPROVAL_VALUE}\`.\n`,
  );
  process.exitCode = 1;
}

try {
  main();
} catch (error) {
  process.stderr.write(
    `check-ratchet-caps: ${error instanceof Error ? error.message : String(error)}\n`,
  );
  process.exitCode = 2;
}
