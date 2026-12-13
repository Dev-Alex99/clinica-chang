import { z } from "zod";

/**
 * The status the backup sidecar (`docker/backup.sh`) writes after every run. It holds no paths,
 * secrets or patient data: times, an outcome, a size and whether the off-site copy is configured.
 */
const backupStatusSchema = z.object({
  lastRunAt: z.string().datetime(),
  lastRunOk: z.boolean(),
  lastSuccessAt: z.string().datetime().nullable(),
  lastSuccessBytes: z.number().int().nonnegative().nullable(),
  remoteEnabled: z.boolean(),
});

export type BackupStatus = z.infer<typeof backupStatusSchema>;

/** A copy runs every 24 h; two more hours cover a slow run before the copy counts as late. */
export const BACKUP_MAX_AGE_HOURS = 26;

const HOUR_MS = 60 * 60 * 1000;

export type BackupFreshnessState = "ok" | "stale" | "failed" | "unknown";

export interface BackupFreshness {
  /** `unknown`: the sidecar has recorded no run on this server. */
  readonly state: BackupFreshnessState;
  readonly lastSuccessAt: string | null;
  /** Whole hours since the last good copy (a copy stamped ahead of the clock counts as 0). */
  readonly lastSuccessAgeHours: number | null;
  readonly lastSuccessBytes: number | null;
  /** Whether the encrypted off-site copy (`BACKUP_REMOTE`) is configured; null when unknown. */
  readonly remoteEnabled: boolean | null;
}

/** The sidecar's status, or null when the value is not in its format. */
export function parseBackupStatus(value: unknown): BackupStatus | null {
  const parsed = backupStatusSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/** How fresh the last good copy is at `now`, and whether the last run failed. */
export function assessBackupFreshness(status: BackupStatus | null, now: Date): BackupFreshness {
  if (status === null) {
    return {
      state: "unknown",
      lastSuccessAt: null,
      lastSuccessAgeHours: null,
      lastSuccessBytes: null,
      remoteEnabled: null,
    };
  }

  const lastSuccess = status.lastSuccessAt === null ? null : new Date(status.lastSuccessAt);
  const ageMs = lastSuccess === null ? null : Math.max(0, now.getTime() - lastSuccess.getTime());
  const state: BackupFreshnessState =
    !status.lastRunOk || ageMs === null
      ? "failed"
      : ageMs > BACKUP_MAX_AGE_HOURS * HOUR_MS
        ? "stale"
        : "ok";

  return {
    state,
    lastSuccessAt: lastSuccess === null ? null : lastSuccess.toISOString(),
    lastSuccessAgeHours: ageMs === null ? null : Math.floor(ageMs / HOUR_MS),
    lastSuccessBytes: status.lastSuccessBytes,
    remoteEnabled: status.remoteEnabled,
  };
}
