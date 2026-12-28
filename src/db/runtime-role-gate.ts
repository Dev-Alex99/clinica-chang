import { isDatabaseUnavailable } from "@/lib/http/database-outage";
import { logger } from "@/lib/logger";
import {
  assertRuntimeRoleIsRestricted,
  readRuntimeRole,
  UnrestrictedDatabaseRoleError,
  type RuntimeRole,
  type SqlQueryable,
} from "./runtime-role";

/**
 * Process-wide fail-closed gate for PostgreSQL Row-Level Security role verification (reliability
 * ticket 08, spec 02 ticket 16).
 *
 * Next.js 15 caches a rejected `instrumentation.register()` promise forever in both
 * `registerInstrumentationPromise` and `BaseServer.preparedPromise`, wedging the server on bare
 * 500s even after PostgreSQL comes back up. To avoid that while staying strictly fail-closed:
 *
 * 1. If PostgreSQL is reachable at start-up and the role is unrestricted (superuser / BYPASSRLS),
 *    `verifyRuntimeRoleAtStartup` rejects immediately so the server never serves clinic data.
 * 2. If PostgreSQL is unreachable at start-up (`isDatabaseUnavailable`), `verifyRuntimeRoleAtStartup`
 *    marks the gate `"pending"`, schedules a `.unref()` background retry with capped exponential
 *    backoff, and resolves so Next.js finishes preparing. While PostgreSQL is down, `/login` still
 *    renders in pt-BR and API routes answer 503 instead of wedging permanently.
 * 3. Every checkout from the application pool (`getDbPool`) passes through `getRuntimeRolePoolGate`.
 *    While `"pending"`, the first connection runs `readRuntimeRole` before any application query:
 *    a restricted role flips the gate to `"verified"` (recovering without a restart); an
 *    unrestricted role flips it to `"rejected"` and refuses every query forever.
 *
 * State lives on `globalThis` because Next.js bundles `instrumentation.ts` and route modules into
 * separate chunks inside the same Node.js process.
 */

export type RuntimeRoleGateStatus = "idle" | "verified" | "pending" | "rejected";

export interface RuntimeRolePoolGate {
  assertNotRejected(): void;
  verifyClient(client: SqlQueryable): Promise<void>;
}

export interface VerifyStartupOptions {
  /** Override the role probe (tests). */
  readonly checkRole?: (databaseUrl: string) => Promise<RuntimeRole>;
  /** Backoff schedule in milliseconds for background retries while `"pending"`. */
  readonly retryDelaysMs?: readonly number[];
}

interface RuntimeRoleGateState {
  status: RuntimeRoleGateStatus;
  rejectedError: UnrestrictedDatabaseRoleError | null;
  inFlight: Promise<void> | null;
  retryTimer: ReturnType<typeof setTimeout> | null;
  retryAttempt: number;
}

declare global {
  var __curadeskRuntimeRoleGateState: RuntimeRoleGateState | undefined;
}

const DEFAULT_RETRY_DELAYS_MS: readonly number[] = [1_000, 2_000, 4_000, 8_000, 15_000, 30_000];

function getGateState(): RuntimeRoleGateState {
  if (globalThis.__curadeskRuntimeRoleGateState === undefined) {
    globalThis.__curadeskRuntimeRoleGateState = {
      status: "idle",
      rejectedError: null,
      inFlight: null,
      retryTimer: null,
      retryAttempt: 0,
    };
  }
  return globalThis.__curadeskRuntimeRoleGateState;
}

function clearRetryTimer(state: RuntimeRoleGateState): void {
  if (state.retryTimer !== null) {
    clearTimeout(state.retryTimer);
    state.retryTimer = null;
  }
}

function markVerified(state: RuntimeRoleGateState): void {
  clearRetryTimer(state);
  state.status = "verified";
  state.rejectedError = null;
  state.retryAttempt = 0;
}

function markRejected(state: RuntimeRoleGateState, error: UnrestrictedDatabaseRoleError): void {
  clearRetryTimer(state);
  state.status = "rejected";
  state.rejectedError = error;
}

function nextBackoffDelayMs(attempt: number, schedule: readonly number[]): number {
  const index = Math.min(attempt, Math.max(schedule.length - 1, 0));
  return schedule[index] ?? 30_000;
}

function scheduleBackgroundRetry(
  state: RuntimeRoleGateState,
  databaseUrl: string,
  checkRole: (url: string) => Promise<RuntimeRole>,
  retryDelaysMs: readonly number[],
): void {
  clearRetryTimer(state);
  if (state.status !== "pending") {
    return;
  }
  const delayMs = nextBackoffDelayMs(state.retryAttempt, retryDelaysMs);
  state.retryAttempt += 1;

  const timer = setTimeout(() => {
    state.retryTimer = null;
    if (state.status !== "pending") {
      return;
    }
    void runBackgroundRetry(state, databaseUrl, checkRole, retryDelaysMs);
  }, delayMs);
  timer.unref();
  state.retryTimer = timer;
}

async function runBackgroundRetry(
  state: RuntimeRoleGateState,
  databaseUrl: string,
  checkRole: (url: string) => Promise<RuntimeRole>,
  retryDelaysMs: readonly number[],
): Promise<void> {
  if (state.status !== "pending") {
    return;
  }
  try {
    const role = await checkRole(databaseUrl);
    if (state.status !== "pending") {
      return;
    }
    markVerified(state);
    logger.info("Database runtime role verified after startup recovery", { role: role.name });
  } catch (error: unknown) {
    if (state.status !== "pending") {
      return;
    }
    if (error instanceof UnrestrictedDatabaseRoleError) {
      markRejected(state, error);
      logger.error(
        "Database role bypasses Row-Level Security after startup recovery; refusing database access",
        { role: error.role },
      );
      return;
    }
    if (!isDatabaseUnavailable(error)) {
      logger.error("Unexpected error while retrying database runtime role check", {
        errorName: error instanceof Error ? error.name : "UnknownError",
      });
    }
    scheduleBackgroundRetry(state, databaseUrl, checkRole, retryDelaysMs);
  }
}

/**
 * Start-up entry point called from `instrumentation-node.ts`.
 *
 * Returns the verified `RuntimeRole` when PostgreSQL is reachable and restricted, returns `null`
 * when PostgreSQL is temporarily unreachable (leaving the fail-closed pool gate `"pending"` and
 * scheduling background retries), and throws on an unrestricted role or non-outage error.
 */
export async function verifyRuntimeRoleAtStartup(
  databaseUrl: string,
  options: VerifyStartupOptions = {},
): Promise<RuntimeRole | null> {
  const checkRole = options.checkRole ?? assertRuntimeRoleIsRestricted;
  const retryDelaysMs = options.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  const state = getGateState();
  clearRetryTimer(state);
  state.inFlight = null;

  try {
    const role = await checkRole(databaseUrl);
    markVerified(state);
    return role;
  } catch (error: unknown) {
    if (error instanceof UnrestrictedDatabaseRoleError) {
      markRejected(state, error);
      throw error;
    }
    if (isDatabaseUnavailable(error)) {
      state.status = "pending";
      state.rejectedError = null;
      state.retryAttempt = 0;
      logger.warn(
        "Database unavailable at server startup; deferring runtime role verification until PostgreSQL responds",
        { errorName: error instanceof Error ? error.name : "UnknownError" },
      );
      scheduleBackgroundRetry(state, databaseUrl, checkRole, retryDelaysMs);
      return null;
    }
    throw error;
  }
}

/** Current gate status (diagnostics and tests). */
export function getRuntimeRoleGateStatus(): RuntimeRoleGateStatus {
  return getGateState().status;
}

/** Cancels any background retry timer and resets the gate to `"idle"` (tests only). */
export function resetRuntimeRoleGate(): void {
  const state = getGateState();
  clearRetryTimer(state);
  state.status = "idle";
  state.rejectedError = null;
  state.inFlight = null;
  state.retryAttempt = 0;
}

/** Pool-level fail-closed gate used by `getDbPool()` in `src/db/index.ts`. */
export function getRuntimeRolePoolGate(): RuntimeRolePoolGate {
  return {
    assertNotRejected(): void {
      const state = getGateState();
      if (state.status === "rejected" && state.rejectedError !== null) {
        throw state.rejectedError;
      }
    },

    async verifyClient(client: SqlQueryable): Promise<void> {
      const state = getGateState();
      if (state.status === "idle" || state.status === "verified") {
        return;
      }
      if (state.status === "rejected" && state.rejectedError !== null) {
        throw state.rejectedError;
      }
      if (state.inFlight !== null) {
        await state.inFlight;
        return;
      }

      const check = (async () => {
        const role = await readRuntimeRole(client);
        if (!role.rlsEnforced) {
          const error = new UnrestrictedDatabaseRoleError(role.name);
          markRejected(state, error);
          logger.error(
            "Database role bypasses Row-Level Security after startup recovery; refusing database access",
            { role: role.name },
          );
          throw error;
        }
        markVerified(state);
        logger.info("Database runtime role verified after startup recovery", { role: role.name });
      })();

      state.inFlight = check;
      try {
        await check;
      } finally {
        if (state.inFlight === check) {
          state.inFlight = null;
        }
      }
    },
  };
}
