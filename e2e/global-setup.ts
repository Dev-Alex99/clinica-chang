import { startWorktreeWrites } from "./support/worktree-writes";

/**
 * Runs the whole E2E next to a worktree that keeps writing, as the main checkout's agent
 * worktrees do, so a tool that watches more than the app's own files fails here and in CI.
 * Returns the teardown that stops the writes and removes the canary.
 */
export default async function globalSetup(): Promise<() => Promise<void>> {
  return startWorktreeWrites(process.cwd());
}
