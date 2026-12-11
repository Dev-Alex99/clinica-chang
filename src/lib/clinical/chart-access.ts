import { and, eq, gte, lte } from "drizzle-orm";
import { encounters } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";
import { formatDateInClinicTimezone, parseClinicRangeBoundary } from "@/lib/appointments/appointment-schemas";
import type { AuthActor } from "@/lib/auth/roles";

/**
 * Why an actor may open a patient's chart (spec 03, D5). Ticket 09 adds `GRANT`, a reasoned and
 * audited access valid until the end of the clinic day.
 */
export type ChartAccessBasis = "ASSIGNED_ENCOUNTER" | "NONE";

/** 403: the actor has no basis to open this chart and must state a reason first. */
export class ChartAccessReasonRequiredError extends Error {
  public readonly statusCode = 403 as const;
  public readonly code = "CHART_ACCESS_REASON_REQUIRED" as const;
  public readonly userMessagePtBr =
    "Você não tem atendimento com este paciente hoje. Informe o motivo para acessar o prontuário.";

  constructor(patientId: string) {
    super(`No chart access basis for patient ${patientId}`);
    this.name = "ChartAccessReasonRequiredError";
  }
}

/**
 * The single seam that decides chart access: `ASSIGNED_ENCOUNTER` when the actor is the
 * professional of an encounter of the patient checked in today (clinic timezone), in any status.
 * Runs on the caller's clinic transaction, so another clinic's encounters are never seen.
 */
export async function resolveChartAccess(
  tx: TenantTx,
  actor: AuthActor,
  patientId: string,
  now: Date = new Date(),
): Promise<ChartAccessBasis> {
  if (actor.professionalId === null || actor.professionalId.trim().length === 0) {
    return "NONE";
  }
  const today = formatDateInClinicTimezone(now);
  const [assigned] = await tx
    .select({ id: encounters.id })
    .from(encounters)
    .where(
      and(
        eq(encounters.patientId, patientId),
        eq(encounters.professionalId, actor.professionalId),
        gte(encounters.checkedInAt, parseClinicRangeBoundary(today, "start")),
        lte(encounters.checkedInAt, parseClinicRangeBoundary(today, "end")),
      ),
    )
    .limit(1);
  return assigned === undefined ? "NONE" : "ASSIGNED_ENCOUNTER";
}

/** {@link resolveChartAccess}, throwing `ChartAccessReasonRequiredError` when there is no basis. */
export async function assertChartAccess(
  tx: TenantTx,
  actor: AuthActor,
  patientId: string,
): Promise<Exclude<ChartAccessBasis, "NONE">> {
  const basis = await resolveChartAccess(tx, actor, patientId);
  if (basis === "NONE") {
    throw new ChartAccessReasonRequiredError(patientId);
  }
  return basis;
}
