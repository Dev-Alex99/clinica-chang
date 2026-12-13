import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { CANARY_WORKTREE, startWorktreeWrites } from "./worktree-writes";

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

describe("startWorktreeWrites", () => {
  let root = "";

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("keeps rewriting a log under .claude/worktrees/ until stopped, then removes the canary", async () => {
    root = await mkdtemp(path.join(tmpdir(), "worktree-writes-"));
    const log = path.join(root, ".claude", "worktrees", "e2e-write-canary", ".verify", "test.log");

    const stop = await startWorktreeWrites(root, 10);
    const first = await readFile(log, "utf8");
    await wait(60);
    const later = await readFile(log, "utf8");
    await stop();

    expect(first).toMatch(/^write 1 /);
    expect(later).not.toBe(first);
    await expect(stat(path.join(root, CANARY_WORKTREE))).rejects.toThrow(/ENOENT/);
    await expect(stat(path.join(root, ".claude", "worktrees"))).resolves.toBeTruthy();
  });
});
