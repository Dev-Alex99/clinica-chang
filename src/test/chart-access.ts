import type { TenantScope } from "@/db/tenant-scope";
import type { AuthActor } from "@/lib/auth/roles";
import { grantChartAccess } from "@/lib/clinical/chart-access-service";

const META = { ipAddress: "127.0.0.1", userAgent: "vitest-chart-access-fixture" } as const;

/**
 * Opens `patientId`'s chart to `actor` for the rest of the clinic day, as the reason dialog does
 * (spec 03, D5): suites whose clinician has no encounter today with the patient they read or edit.
 */
export async function grantTestChartAccess(
  scope: TenantScope,
  actor: AuthActor,
  patientId: string,
): Promise<void> {
  await grantChartAccess(scope, actor, { patientId, reasonCode: "CONTINUITY_OF_CARE" }, META);
}
