import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";

/**
 * Where the E2E run plays a linked worktree of another agent. The main checkout holds those
 * worktrees under `.claude/worktrees/`, and they write builds and logs all the time; a checkout
 * of CI or of a worktree has none.
 */
export const CANARY_WORKTREE = path.join(".claude", "worktrees", "e2e-write-canary");

/** How often the canary writes: about the pace of an agent's `pnpm verify` logs. */
export const CANARY_WRITE_INTERVAL_MS = 200;

/**
 * Keeps rewriting a log file in a canary worktree inside `root` until the returned function
 * stops it and removes the canary. A tool of the app that watches or scans the whole checkout
 * (the Tailwind scan of 2026-12-12) then rebuilds on every write, and the E2E fails in CI as it
 * did in the main checkout, instead of passing wherever no other worktree is at work.
 */
export async function startWorktreeWrites(
  root: string,
  intervalMs: number = CANARY_WRITE_INTERVAL_MS,
): Promise<() => Promise<void>> {
  const canary = path.join(root, CANARY_WORKTREE);
  const log = path.join(canary, ".verify", "test.log");
  await mkdir(path.dirname(log), { recursive: true });
  let writes = 0;
  const write = async (): Promise<void> => {
    writes += 1;
    await writeFile(log, `write ${writes} at ${new Date().toISOString()}\n`);
  };
  await write();
  let pending: Promise<void> = Promise.resolve();
  const timer = setInterval(() => {
    pending = pending.then(write, write);
  }, intervalMs);

  return async () => {
    clearInterval(timer);
    await pending.catch(() => undefined);
    await rm(canary, { recursive: true, force: true });
  };
}
