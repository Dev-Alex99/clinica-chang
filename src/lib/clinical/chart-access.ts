import { and, desc, eq, gt, gte, lte } from "drizzle-orm";
import { chartAccessGrants, encounters, patients } from "@/db/schema";
import type { AuditedRefusal, TenantTx } from "@/db/tenant-scope";
import {
  formatDateInClinicTimezone,
  parseClinicRangeBoundary,
} from "@/lib/appointments/appointment-schemas";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { AuthorizationError } from "@/lib/auth/rbac";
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

/**
 * 403: the actor has no basis to open this chart and must state a reason first. An
 * `AuthorizationError`, so every route answers it with its code, and an {@link AuditedRefusal}:
 * the `TenantScope` that rolls back its transaction still records `ACCESS_DENIED` for the patient.
 */
export class ChartAccessReasonRequiredError extends AuthorizationError implements AuditedRefusal {
  public override readonly code = CHART_ACCESS_REASON_REQUIRED;
  readonly #patientId: string;
  readonly #actor: AuthActor;
  #audited = false;

  constructor(patientId: string, actor: AuthActor) {
    super({
      actorId: actor.userId,
      resource: "clinical_records",
      action: "read",
      message: `No chart access basis for patient ${patientId}`,
      userMessagePtBr:
        "Você não tem atendimento com este paciente hoje. Informe o motivo para acessar o prontuário.",
    });
    this.name = "ChartAccessReasonRequiredError";
    this.#patientId = patientId;
    this.#actor = actor;
  }

  async auditRefusal(tx: TenantTx): Promise<void> {
    if (this.#audited) {
      return;
    }
    await recordAuditEvent(tx, {
      actorId: this.#actor.userId,
      actorRole: this.#actor.activeRole ?? this.#actor.roles[0] ?? "UNKNOWN",
      action: "ACCESS_DENIED",
      resourceType: "chart_access_grant",
      resourceId: null,
      patientId: this.#patientId,
      metadata: { reason: CHART_ACCESS_REASON_REQUIRED },
    });
    this.#audited = true;
  }
}

/** Only this module holds it, so only this module mints a {@link PatientChart}. */
const CHART_PROOF: unique symbol = Symbol("PatientChart");

/**
 * Proof that chart access to `patientId` was resolved for the acting clinician in this clinic
 * (spec 03, D5 and ticket 20): today's assigned encounter or a reasoned grant. Only
 * {@link openPatientChart} and {@link openEncounterChart} return one; the reads and writes of a
 * patient's clinical data take it as a parameter, so a call that skipped the check does not
 * compile. Its private field makes the type nominal: an object literal is not a chart.
 */
export class PatientChart {
  readonly #access: GrantedChartAccess;

  constructor(
    proof: typeof CHART_PROOF,
    public readonly patientId: string,
    access: GrantedChartAccess,
  ) {
    if (proof !== CHART_PROOF) {
      throw new Error("A PatientChart is only opened by chart-access");
    }
    this.#access = access;
  }

  /** Why the chart is open; its audit metadata is {@link chartAccessAuditMetadata}. */
  get access(): GrantedChartAccess {
    return this.#access;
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

/**
 * {@link resolveChartAccess}, throwing `ChartAccessReasonRequiredError` when there is no basis.
 * Module-private (review N6): a clinical read or write opens a {@link PatientChart} instead.
 */
async function assertChartAccess(
  tx: TenantTx,
  actor: AuthActor,
  patientId: string,
): Promise<GrantedChartAccess> {
  const access = await resolveChartAccess(tx, actor, patientId);
  if (access.basis === "NONE") {
    throw new ChartAccessReasonRequiredError(patientId, actor);
  }
  return access;
}

/** 404 for a patient the clinic does not have, another clinic's included (RLS). */
export async function requireClinicPatient(tx: TenantTx, patientId: string): Promise<void> {
  const [patient] = await tx
    .select({ id: patients.id })
    .from(patients)
    .where(eq(patients.id, patientId))
    .limit(1);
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

/**
 * Opens the chart of `patientId`: 404 for a patient the clinic does not have, then 403
 * `CHART_ACCESS_REASON_REQUIRED` (audited) without today's assigned encounter or a grant.
 */
export async function openPatientChart(
  tx: TenantTx,
  actor: AuthActor,
  patientId: string,
): Promise<PatientChart> {
  return new PatientChart(
    CHART_PROOF,
    patientId,
    await assertPatientChartAccess(tx, actor, patientId),
  );
}

/**
 * Opens the chart through one encounter, for work filed under it (a record, a document):
 * `undefined` when the clinic has no such encounter (the caller's 404). The actor needs chart
 * access to its patient and, unless that access is a reasoned grant, must be the encounter's
 * own professional; otherwise 403 `CHART_ACCESS_REASON_REQUIRED` (audited).
 */
export async function openEncounterChart(
  tx: TenantTx,
  actor: AuthActor,
  encounterId: string,
): Promise<PatientChart | undefined> {
  const [encounter] = await tx
    .select({ patientId: encounters.patientId, professionalId: encounters.professionalId })
    .from(encounters)
    .where(eq(encounters.id, encounterId))
    .limit(1);
  if (encounter === undefined) {
    return undefined;
  }
  const access = await assertChartAccess(tx, actor, encounter.patientId);
  if (access.basis !== "GRANT" && encounter.professionalId !== actor.professionalId) {
    throw new ChartAccessReasonRequiredError(encounter.patientId, actor);
  }
  return new PatientChart(CHART_PROOF, encounter.patientId, access);
}

/** What a chart read adds to its audit metadata: the basis and, for a grant, its id. */
export function chartAccessAuditMetadata(access: GrantedChartAccess | PatientChart | null): {
  readonly accessBasis?: Exclude<ChartAccessBasis, "NONE">;
  readonly grantId?: string;
} {
  if (access === null) {
    return {};
  }
  const granted = access instanceof PatientChart ? access.access : access;
  return granted.basis === "GRANT"
    ? { accessBasis: "GRANT", grantId: granted.grantId }
    : { accessBasis: granted.basis };
}
