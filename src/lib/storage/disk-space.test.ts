import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { logger } from "@/lib/logger";
import {
  classifyDiskSpace,
  CRITICAL_FREE_BYTES,
  LOW_FREE_BYTES,
  readStorageDiskSpace,
} from "./disk-space";

const GIB = 1024 * 1024 * 1024;

describe("storage disk space check", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("classifies disk space as ok, low or critical by absolute bytes and percentage", () => {
    expect(classifyDiskSpace(10 * GIB, 40 * GIB)).toBe("ok");
    expect(classifyDiskSpace(LOW_FREE_BYTES, 40 * GIB)).toBe("low");
    expect(classifyDiskSpace(5 * GIB, 40 * GIB)).toBe("low"); // 12.5% < 15%
    expect(classifyDiskSpace(CRITICAL_FREE_BYTES, 40 * GIB)).toBe("critical");
    expect(classifyDiskSpace(1 * GIB, 40 * GIB)).toBe("critical"); // 2.5% < 5%
  });

  it("reads free and total bytes on an existing directory and walks up when the leaf does not exist yet", async () => {
    const base = await mkdtemp(join(tmpdir(), "clinica-chang-disk-space-"));
    try {
      const nestedMissing = join(base, "not-created-yet", "attachments");
      const result = await readStorageDiskSpace({ targetPath: nestedMissing });

      expect(["ok", "low", "critical"]).toContain(result.status);
      expect(typeof result.freeBytes).toBe("number");
      expect(typeof result.totalBytes).toBe("number");
      expect(result.freeBytes).toBeGreaterThanOrEqual(0);
      expect(result.totalBytes).toBeGreaterThan(0);
    } finally {
      await rm(base, { recursive: true, force: true });
    }
  });

  it("degrades to unknown and logs a warning without leaking paths when statfs fails", async () => {
    const warn = vi.spyOn(logger, "warn").mockImplementation(() => undefined);
    const result = await readStorageDiskSpace({
      targetPath: "/secret/clinic/storage",
      statFsFn: async () => {
        throw Object.assign(new Error("EACCES: permission denied '/secret/clinic/storage'"), {
          code: "EACCES",
        });
      },
    });

    expect(result).toEqual({ status: "unknown", freeBytes: null, totalBytes: null });
    expect(warn).toHaveBeenCalledWith("Storage disk space check failed", { errorName: "Error" });
    expect(JSON.stringify(warn.mock.calls)).not.toContain("/secret/clinic/storage");
  });
});
