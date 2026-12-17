import type { PlatformDb } from "@/db";
import { provisionRehearsalClinic, teardownRehearsalClinic } from "@/lib/platform/rehearsal-clinic";
import { REHEARSAL_TARGET } from "@/lib/platform/rehearsal-clinic-profile";
import type { RehearsalTarget } from "@/lib/platform/rehearsal-clinic-profile";

interface Sink {
  write(text: string): void;
}

export interface RehearsalCommandDependencies {
  readonly owner: PlatformDb;
  readonly stdout: Sink;
  readonly stderr: Sink;
  readonly readInput: () => Promise<string>;
  readonly target?: RehearsalTarget;
}

/**
 * `clinic-admin rehearsal-provision`: reads the payload of `pnpm rehearsal:credentials payload`
 * from stdin (never from the arguments, which `ps` shows) and prints only ids and counts.
 */
export async function runRehearsalProvision(deps: RehearsalCommandDependencies): Promise<number> {
  let payload: unknown;
  try {
    payload = JSON.parse(await deps.readInput());
  } catch {
    deps.stderr.write(
      "stdin did not hold the rehearsal payload: pipe `pnpm rehearsal:credentials payload` into this command.\n",
    );
    return 2;
  }
  const result = await provisionRehearsalClinic(
    deps.owner,
    payload,
    "cli",
    deps.target ?? REHEARSAL_TARGET,
  );
  deps.stdout.write(
    `Rehearsal clinic ready: id=${result.clinicId} slug=${result.slug} status=ACTIVE` +
      `${result.reactivated ? " (reactivated)" : ""}; ` +
      `${String(result.created)} accounts created, ${String(result.updated)} updated ` +
      "(password and authenticator from the piped credentials).\n",
  );
  return 0;
}

/** `clinic-admin rehearsal-teardown`: suspends the clinic and deactivates its accounts. */
export async function runRehearsalTeardown(deps: RehearsalCommandDependencies): Promise<number> {
  const target = deps.target ?? REHEARSAL_TARGET;
  const result = await teardownRehearsalClinic(deps.owner, "cli", target);
  deps.stdout.write(
    `Rehearsal clinic ${target.slug} is SUSPENDED; ${String(result.deactivated)} accounts deactivated.` +
      (result.suspended ? "" : " It was already suspended.") +
      " Its records and audit logs stay, as they must.\n",
  );
  return 0;
}
