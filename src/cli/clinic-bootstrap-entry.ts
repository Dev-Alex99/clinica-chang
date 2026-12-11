import { LEGACY_CLINIC_ID } from "@/db/clinic-id";
import { syncObservationCodes } from "@/db/seed-observation-codes";
import { bootstrapClinic } from "@/lib/platform/clinic-bootstrap";
import type { BootstrapAdmin } from "@/lib/platform/clinic-bootstrap";
import { openOwnerDatabase } from "./owner-database";

/** Reads the first administrator from `BOOTSTRAP_ADMIN_*`; `null` when no password is set. */
function bootstrapAdminFromEnv(env: NodeJS.ProcessEnv): BootstrapAdmin | null {
  const password = env.BOOTSTRAP_ADMIN_PASSWORD?.trim() ?? "";
  if (password.length === 0) {
    return null;
  }
  const signatureTitle = env.BOOTSTRAP_ADMIN_SIGNATURE_TITLE?.trim() ?? "";
  return {
    email: env.BOOTSTRAP_ADMIN_EMAIL ?? "",
    password,
    fullName: env.BOOTSTRAP_ADMIN_NAME ?? "",
    crm: env.BOOTSTRAP_ADMIN_CRM ?? "",
    ...(signatureTitle.length === 0 ? {} : { signatureTitle }),
  };
}

/**
 * The global `observation_codes` catalog (spec 04, D2), synced from the repository by the deploy
 * bootstrap (`docker/bootstrap.mjs`) before the application opens. Logs only counts.
 */
export async function syncObservationCodesFromEnv(
  env: NodeJS.ProcessEnv,
  log: (message: string) => void,
): Promise<void> {
  const owner = openOwnerDatabase(env);
  try {
    const shipped = await syncObservationCodes(owner.db);
    log(`Synced observation codes catalog (${String(shipped)} codes in catalog).`);
  } finally {
    await owner.end();
  }
}

/**
 * Clinic nº 1's part of the deploy bootstrap, called by `docker/bootstrap.mjs` from the bundle
 * `/app/docker/clinic-bootstrap.cjs` (`pnpm build:cli`). Seeds its template catalog and its first
 * administrator through the shared provisioning module (spec 02, D15). Logs only counts and flags.
 */
export async function bootstrapClinicOneFromEnv(
  env: NodeJS.ProcessEnv,
  log: (message: string) => void,
): Promise<void> {
  const admin = bootstrapAdminFromEnv(env);
  if (admin === null) {
    log("BOOTSTRAP_ADMIN_PASSWORD not set; skipping initial admin bootstrap.");
  }
  const owner = openOwnerDatabase(env);
  try {
    const result = await bootstrapClinic(owner.db, LEGACY_CLINIC_ID, admin);
    if (result.templateSeeded) {
      log("Seeded clinic nº 1's template specialties and rooms.");
    }
    if (result.adminCreated) {
      log("Initial admin user created successfully.");
    } else if (admin !== null) {
      log("An administrator already exists; skipping initial admin bootstrap.");
    }
  } finally {
    await owner.end();
  }
}
