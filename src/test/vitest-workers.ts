/**
 * Parses the optional `VITEST_MAX_WORKERS` environment variable used to cap Vitest's worker
 * parallelism (for example on an interactive developer machine running parallel agent worktrees).
 *
 * Returns `undefined` when unset or blank so Vitest keeps its default worker count. Throws on
 * invalid, zero, negative, or non-integer values so a typo never silently runs uncapped.
 */
export function parseVitestMaxWorkers(raw: string | undefined): number | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  if (!/^\d+$/.test(trimmed)) {
    throw new Error(
      `Invalid VITEST_MAX_WORKERS=${JSON.stringify(raw)}: expected a positive integer (e.g. 3).`,
    );
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 1) {
    throw new Error(
      `Invalid VITEST_MAX_WORKERS=${JSON.stringify(raw)}: expected a positive integer (e.g. 3).`,
    );
  }
  return parsed;
}
