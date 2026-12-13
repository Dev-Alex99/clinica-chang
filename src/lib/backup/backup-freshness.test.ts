import { describe, expect, it } from "vitest";
import { assessBackupFreshness, parseBackupStatus } from "./backup-freshness";

const NOW = new Date("2026-12-13T12:00:00.000Z");

function status(overrides: Record<string, unknown> = {}): unknown {
  return {
    lastRunAt: "2026-12-13T02:00:00Z",
    lastRunOk: true,
    lastSuccessAt: "2026-12-13T02:00:00Z",
    lastSuccessBytes: 535_000,
    remoteEnabled: true,
    ...overrides,
  };
}

describe("assessBackupFreshness", () => {
  it("is ok when the last run succeeded within 26 hours", () => {
    const freshness = assessBackupFreshness(parseBackupStatus(status()), NOW);

    expect(freshness).toEqual({
      state: "ok",
      lastSuccessAt: "2026-12-13T02:00:00.000Z",
      lastSuccessAgeHours: 10,
      lastSuccessBytes: 535_000,
      remoteEnabled: true,
    });
  });

  it("is still ok at exactly 26 hours", () => {
    const freshness = assessBackupFreshness(
      parseBackupStatus(
        status({ lastRunAt: "2026-12-12T10:00:00Z", lastSuccessAt: "2026-12-12T10:00:00Z" }),
      ),
      NOW,
    );

    expect(freshness.state).toBe("ok");
    expect(freshness.lastSuccessAgeHours).toBe(26);
  });

  it("is stale once the last good copy is older than 26 hours", () => {
    const freshness = assessBackupFreshness(
      parseBackupStatus(
        status({ lastRunAt: "2026-12-12T09:59:00Z", lastSuccessAt: "2026-12-12T09:59:00Z" }),
      ),
      NOW,
    );

    expect(freshness.state).toBe("stale");
    expect(freshness.lastSuccessAgeHours).toBe(26);
  });

  it("is failed when the last run failed, even with a recent good copy", () => {
    const freshness = assessBackupFreshness(
      parseBackupStatus(status({ lastRunAt: "2026-12-13T11:00:00Z", lastRunOk: false })),
      NOW,
    );

    expect(freshness.state).toBe("failed");
    expect(freshness.lastSuccessAgeHours).toBe(10);
  });

  it("is failed when no run ever succeeded", () => {
    const freshness = assessBackupFreshness(
      parseBackupStatus(status({ lastRunOk: false, lastSuccessAt: null, lastSuccessBytes: null })),
      NOW,
    );

    expect(freshness).toEqual({
      state: "failed",
      lastSuccessAt: null,
      lastSuccessAgeHours: null,
      lastSuccessBytes: null,
      remoteEnabled: true,
    });
  });

  it("is unknown when no status was recorded", () => {
    expect(assessBackupFreshness(null, NOW)).toEqual({
      state: "unknown",
      lastSuccessAt: null,
      lastSuccessAgeHours: null,
      lastSuccessBytes: null,
      remoteEnabled: null,
    });
  });

  it("counts a copy stamped ahead of the server clock as zero hours old", () => {
    const freshness = assessBackupFreshness(
      parseBackupStatus(
        status({ lastRunAt: "2026-12-13T12:05:00Z", lastSuccessAt: "2026-12-13T12:05:00Z" }),
      ),
      NOW,
    );

    expect(freshness.state).toBe("ok");
    expect(freshness.lastSuccessAgeHours).toBe(0);
  });

  it("reports whether the off-site copy is configured", () => {
    const freshness = assessBackupFreshness(
      parseBackupStatus(status({ remoteEnabled: false })),
      NOW,
    );

    expect(freshness.state).toBe("ok");
    expect(freshness.remoteEnabled).toBe(false);
  });
});

describe("parseBackupStatus", () => {
  it("rejects a status that is not the sidecar's format", () => {
    expect(parseBackupStatus({ lastRunOk: "yes" })).toBeNull();
    expect(parseBackupStatus(status({ lastSuccessAt: "yesterday" }))).toBeNull();
    expect(parseBackupStatus("not json")).toBeNull();
  });
});
