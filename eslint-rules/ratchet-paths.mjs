// @ts-check
import path from "node:path";

/** JSON schema for a `{ "relative/path.tsx": allowance }` legacy map. */
export const legacyAllowanceSchema = {
  type: "object",
  additionalProperties: { type: "integer", minimum: 1 },
};

/**
 * Repo-relative, forward-slash path used as the key in `ratchets.json`.
 *
 * @param {string} cwd
 * @param {string} filename
 * @returns {string}
 */
export function relativeLintPath(cwd, filename) {
  return path.relative(cwd, filename).split(path.sep).join("/");
}
