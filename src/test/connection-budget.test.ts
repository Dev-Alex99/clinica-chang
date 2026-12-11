import { describe, expect, it } from "vitest";
import { connectionBudgetWarning, PARALLEL_WORKTREES_MAX_CONNECTIONS } from "./connection-budget";

describe("connection budget of parallel worktrees", () => {
  it("warns when the server allows fewer connections than six worktrees' test runs need", () => {
    const warning = connectionBudgetWarning(100);

    expect(warning).toContain("max_connections is 100");
    expect(warning).toContain(String(PARALLEL_WORKTREES_MAX_CONNECTIONS));
    expect(warning).toContain("docker compose up -d postgres");
  });

  it("stays quiet when the server allows enough", () => {
    expect(connectionBudgetWarning(PARALLEL_WORKTREES_MAX_CONNECTIONS)).toBeNull();
    expect(connectionBudgetWarning(500)).toBeNull();
  });
});
