import { and, desc, eq, gt, gte, lte } from "drizzle-orm";
import { chartAccessGrants, encounters, patients } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";
import { formatDateInClinicTimezone, parseClinicRangeBoundary } from "@/lib/appointments/appointment-schemas";
import type { AuthActor } from "@/lib/auth/roles";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import { CHART_ACCESS_REASON_REQUIRED } from "./chart-access-reasons";

/** Why an actor may open a patient's chart (spec 03, D5). */
export type ChartAccessBasis = "ASSIGNED_ENCOUNTER" | "GRANT" | "NONE";

/** The resolved access, with the row that justifies it. */
export type ChartAccess =
  | { readonly basis: "ASSIGNED_ENCOUNTER"; readonly encounterId: string }
  | { readonly basis: "GRANT"; readonly grantId: string }
  | { readonly basis: "NONE" };

export type GrantedChartAccess = Exclude<ChartAccess, { readonly basis: "NONE" }>;

/** 403: the actor has no basis to open this chart and must state a reason first. */
export class ChartAccessReasonRequiredError extends Error {
  public readonly statusCode = 403 as const;
  public readonly code = CHART_ACCESS_REASON_REQUIRED;
  public readonly userMessagePtBr =
    "Você não tem atendimento com este paciente hoje. Informe o motivo para acessar o prontuário.";

  constructor(patientId: string) {
    super(`No chart access basis for patient ${patientId}`);
    this.name = "ChartAccessReasonRequiredError";
  }
}

/** The end of the clinic day (`America/Bahia`) that contains `now`: when a grant lapses. */
export function endOfClinicDay(now: Date): Date {
  return parseClinicRangeBoundary(formatDateInClinicTimezone(now), "end");
}

/**
 * The single seam that decides chart access: `ASSIGNED_ENCOUNTER` when the actor is the
 * professional of an encounter of the patient checked in today (clinic timezone), in any status;
 * else `GRANT` when the actor holds an unexpired reasoned access to the patient. Runs on the
 * caller's clinic transaction, so another clinic's encounters and grants are never seen.
 */
export async function resolveChartAccess(
  tx: TenantTx,
  actor: AuthActor,
  patientId: string,
  now: Date = new Date(),
): Promise<ChartAccess> {
  if (actor.professionalId === null || actor.professionalId.trim().length === 0) {
    return { basis: "NONE" };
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
    .orderBy(desc(encounters.checkedInAt))
    .limit(1);
  if (assigned !== undefined) {
    return { basis: "ASSIGNED_ENCOUNTER", encounterId: assigned.id };
  }
  const [grant] = await tx
    .select({ id: chartAccessGrants.id })
    .from(chartAccessGrants)
    .where(
      and(
        eq(chartAccessGrants.userId, actor.userId),
        eq(chartAccessGrants.professionalId, actor.professionalId),
        eq(chartAccessGrants.patientId, patientId),
        lte(chartAccessGrants.grantedAt, now),
        gt(chartAccessGrants.expiresAt, now),
      ),
    )
    .orderBy(desc(chartAccessGrants.grantedAt))
    .limit(1);
  return grant === undefined ? { basis: "NONE" } : { basis: "GRANT", grantId: grant.id };
}

/** {@link resolveChartAccess}, throwing `ChartAccessReasonRequiredError` when there is no basis. */
export async function assertChartAccess(
  tx: TenantTx,
  actor: AuthActor,
  patientId: string,
): Promise<GrantedChartAccess> {
  const access = await resolveChartAccess(tx, actor, patientId);
  if (access.basis === "NONE") {
    throw new ChartAccessReasonRequiredError(patientId);
  }
  return access;
}

/** 404 for a patient the clinic does not have, another clinic's included (RLS). */
export async function requireClinicPatient(tx: TenantTx, patientId: string): Promise<void> {
  const [patient] = await tx.select({ id: patients.id }).from(patients).where(eq(patients.id, patientId)).limit(1);
  if (patient === undefined) {
    throw new PatientNotFoundError(patientId);
  }
}

/** {@link requireClinicPatient} (404), then {@link assertChartAccess} (403). */
export async function assertPatientChartAccess(
  tx: TenantTx,
  actor: AuthActor,
  patientId: string,
): Promise<GrantedChartAccess> {
  await requireClinicPatient(tx, patientId);
  return assertChartAccess(tx, actor, patientId);
}

/** What a chart read adds to its audit metadata: the basis and, for a grant, its id. */
export function chartAccessAuditMetadata(
  access: GrantedChartAccess | null,
): { readonly accessBasis?: Exclude<ChartAccessBasis, "NONE">; readonly grantId?: string } {
  if (access === null) {
    return {};
  }
  return access.basis === "GRANT" ? { accessBasis: "GRANT", grantId: access.grantId } : { accessBasis: access.basis };
}
