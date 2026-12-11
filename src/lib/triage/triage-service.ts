import { eq } from "drizzle-orm";
import { z } from "zod";
import { lockEncounter } from "@/db/row-locks";
import {
  clinics,
  encounters,
  encounterTriages,
  patients,
  specialties,
  users,
  observations,
} from "@/db/schema";
import { TRIAGE_CHIEF_COMPLAINT_MAX_LENGTH } from "@/db/schema/triage";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { formatDateInClinicTimezone } from "@/lib/appointments/appointment-schemas";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { AuthorizationError, canAccessResource } from "@/lib/auth/rbac";
import type { Action } from "@/lib/auth/rbac";
import { hasRole } from "@/lib/auth/roles";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { chartAccessAuditMetadata, openPatientChart } from "@/lib/clinical/chart-access";
import type { PatientChart } from "@/lib/clinical/chart-access";
import { vitalValuesSchema } from "@/lib/clinical/clinical-schemas";
import type { VitalFlag } from "@/lib/clinical/vital-flags";
import {
  isUnderTwoYearsOld,
  VITAL_SIGN_CODES,
  VITAL_SIGN_DEFINITIONS,
} from "@/lib/clinical/vital-sign-codes";
import type { VitalSignCode, VitalsField } from "@/lib/clinical/vital-sign-codes";
import { EncounterNotFoundError } from "@/lib/encounters/encounter-service";
import { emitQueueNotification } from "@/lib/encounters/sse-hub";
import { flagsOfTriageValues, selectCurrentTriageValues } from "./triage-read";
import type { CurrentTriageValues } from "./triage-read";

const uuidSchema = z.string().uuid("Identificador de atendimento inválido.");

export const recordTriageInputSchema = z.object({
  chiefComplaint: z
    .string()
    .trim()
    .min(1, "Informe o motivo da consulta.")
    .max(
      TRIAGE_CHIEF_COMPLAINT_MAX_LENGTH,
      "O motivo da consulta deve ter no máximo 500 caracteres.",
    ),
  vitalSigns: vitalValuesSchema.optional(),
});

export type RecordTriageInput = z.input<typeof recordTriageInputSchema>;

/** The reception triage of an encounter, with the current value of each measured vital sign. */
export interface EncounterTriageView {
  readonly id: string;
  readonly encounterId: string;
  readonly chiefComplaint: string;
  readonly recordedAt: string;
  readonly recordedByName: string;
  readonly updatedAt: string;
  readonly lockedAt: string | null;
  readonly vitalSigns: Partial<Record<VitalsField, number>>;
  readonly flags: readonly VitalFlag[];
}

export interface EncounterTriageResult {
  readonly triage: EncounterTriageView | null;
  /** Head circumference is asked only before the patient's second birthday. */
  readonly asksHeadCircumference: boolean;
}

/** Psychology sessions have no pre-triage (spec 03, D3). */
export class TriageNotAvailableError extends Error {
  public readonly statusCode = 422 as const;
  public readonly code = "TRIAGE_NOT_AVAILABLE" as const;
  public readonly userMessagePtBr = "A triagem não se aplica a atendimentos de Psicologia.";

  constructor(encounterId: string) {
    super(`Encounter ${encounterId} is a psychology session; triage does not apply`);
    this.name = "TriageNotAvailableError";
  }
}

/** The consultation started (or the encounter closed): the triage can no longer change. */
export class TriageLockedError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "TRIAGE_LOCKED" as const;
  public readonly userMessagePtBr =
    "A triagem não pode mais ser alterada: o atendimento já começou.";

  constructor(encounterId: string) {
    super(`Triage of encounter ${encounterId} is locked`);
    this.name = "TriageLockedError";
  }
}

function previousValueOf(
  current: CurrentTriageValues | undefined,
  code: VitalSignCode,
): number | null {
  return current?.get(code)?.value ?? null;
}

const RECEPTION_DISABLED_MESSAGE = "A triagem pela recepção está desativada nesta clínica.";

function actorRoleOf(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

async function receptionPreTriageEnabled(tx: TenantTx): Promise<boolean> {
  const [clinic] = await tx
    .select({ enabled: clinics.receptionPreTriageEnabled })
    .from(clinics)
    .where(eq(clinics.id, tx.__tenant))
    .limit(1);
  return clinic?.enabled ?? false;
}

async function authorizeTriage(tx: TenantTx, actor: AuthActor, action: Action): Promise<void> {
  const preTriageEnabledForReception = await receptionPreTriageEnabled(tx);
  if (!canAccessResource(actor, "pre_triage", action, { preTriageEnabledForReception })) {
    throw new AuthorizationError({
      actorId: actor.userId,
      resource: "pre_triage",
      action,
      userMessagePtBr:
        !preTriageEnabledForReception && hasRole(actor, "SECRETARY")
          ? RECEPTION_DISABLED_MESSAGE
          : "Apenas a recepção e os médicos registram a triagem.",
    });
  }
}

/**
 * The encounter a triage belongs to. `forUpdate` locks its row until the transaction ends: saves
 * of the same triage, and its start (`transitionEncounter` updates the row), then run one after
 * the other, so a save sees the triage and the status the previous one committed.
 */
async function loadTriageEncounter(tx: TenantTx, encounterId: string) {
  const [encounter] = await tx
    .select({
      id: encounters.id,
      patientId: encounters.patientId,
      professionalId: encounters.professionalId,
      roomId: encounters.roomId,
      status: encounters.status,
      checkedInAt: encounters.checkedInAt,
      version: encounters.version,
      recordDomain: specialties.recordDomain,
      birthDate: patients.birthDate,
    })
    .from(encounters)
    .innerJoin(specialties, eq(encounters.specialtyId, specialties.id))
    .innerJoin(patients, eq(encounters.patientId, patients.id))
    .where(eq(encounters.id, encounterId))
    .limit(1);
  if (encounter === undefined) {
    throw new EncounterNotFoundError(encounterId);
  }
  if (encounter.recordDomain === "PSYCHOLOGY") {
    throw new TriageNotAvailableError(encounterId);
  }
  return encounter;
}

type TriageEncounter = Awaited<ReturnType<typeof loadTriageEncounter>>;

/**
 * Chart access (ADR 0003) for a triage read or write. An encounter checked in today that has not
 * started is the reception window: the queue already shows its triage, and `pre_triage` alone
 * decides. Outside it (a started encounter, or one checked in on another day) the triage is part of
 * the chart, so the actor needs a chart access basis, which reception never has. Returns the open
 * {@link PatientChart} (ticket 20), or `null` inside the reception window.
 */
async function openTriageChart(
  tx: TenantTx,
  actor: AuthActor,
  encounter: TriageEncounter,
  now: Date,
): Promise<PatientChart | null> {
  const inReceptionWindow =
    (encounter.status === "WAITING" || encounter.status === "CALLED") &&
    formatDateInClinicTimezone(encounter.checkedInAt) === formatDateInClinicTimezone(now);
  return inReceptionWindow ? null : openPatientChart(tx, actor, encounter.patientId);
}

async function loadTriageView(
  tx: TenantTx,
  encounterId: string,
): Promise<EncounterTriageView | null> {
  const [triage] = await tx
    .select({ triage: encounterTriages, recordedByName: users.fullName })
    .from(encounterTriages)
    .innerJoin(users, eq(encounterTriages.recordedByUserId, users.id))
    .where(eq(encounterTriages.encounterId, encounterId))
    .limit(1);
  if (triage === undefined) {
    return null;
  }
  const values = (await selectCurrentTriageValues(tx, [triage.triage.id])).get(triage.triage.id);
  const vitalSigns: Partial<Record<VitalsField, number>> = {};
  for (const [code, measurement] of values ?? []) {
    vitalSigns[VITAL_SIGN_DEFINITIONS[code].field] = measurement.value;
  }
  return {
    id: triage.triage.id,
    encounterId: triage.triage.encounterId,
    chiefComplaint: triage.triage.chiefComplaint,
    recordedAt: triage.triage.recordedAt.toISOString(),
    recordedByName: triage.recordedByName,
    updatedAt: triage.triage.updatedAt.toISOString(),
    lockedAt: triage.triage.lockedAt?.toISOString() ?? null,
    vitalSigns,
    flags: flagsOfTriageValues(values),
  };
}

/**
 * Whether the actor may record pre-triage in this clinic: always a doctor, a secretary only while
 * `reception_pre_triage_enabled` is on. Reception uses it to show or hide the "Triagem" action.
 */
export async function canRecordReceptionTriage(
  scope: TenantScope,
  actor: AuthActor,
): Promise<boolean> {
  return scope.run(async (tx) =>
    canAccessResource(actor, "pre_triage", "create", {
      preTriageEnabledForReception: await receptionPreTriageEnabled(tx),
    }),
  );
}

/**
 * The encounter's triage, audited as `TRIAGE_VIEWED` when there is one. A Psychology encounter
 * answers 422 `TRIAGE_NOT_AVAILABLE`; an encounter of another clinic 404.
 */
export async function getEncounterTriage(
  scope: TenantScope,
  actor: AuthActor,
  rawEncounterId: string,
  clientMeta?: RequestClientMetadata,
): Promise<EncounterTriageResult> {
  const encounterId = uuidSchema.parse(rawEncounterId);
  const now = new Date();
  return scope.run(async (tx) => {
    await authorizeTriage(tx, actor, "read");
    const encounter = await loadTriageEncounter(tx, encounterId);
    const chart = await openTriageChart(tx, actor, encounter, now);
    const triage = await loadTriageView(tx, encounterId);
    if (triage !== null) {
      await recordAuditEvent(tx, {
        actorId: actor.userId,
        actorRole: actorRoleOf(actor),
        action: "TRIAGE_VIEWED",
        resourceType: "encounter_triage",
        resourceId: triage.id,
        patientId: encounter.patientId,
        ipAddress: clientMeta?.ipAddress ?? null,
        userAgent: clientMeta?.userAgent ?? null,
        metadata: { encounterId, ...chartAccessAuditMetadata(chart) },
      });
    }
    return {
      triage,
      asksHeadCircumference: isUnderTwoYearsOld(
        encounter.birthDate,
        formatDateInClinicTimezone(now),
      ),
    };
  });
}

/**
 * Creates or updates the triage of a waiting encounter (spec 03, D3): the chief complaint and the
 * vital signs measured at reception. A value that changed becomes a new measurement superseding the
 * previous one; an unchanged value writes nothing. Audits `TRIAGE_RECORDED` or `TRIAGE_UPDATED`
 * with counts only, and notifies the queue with ids only so the rows refetch.
 */
export async function recordTriage(
  scope: TenantScope,
  actor: AuthActor,
  rawEncounterId: string,
  rawInput: RecordTriageInput,
  clientMeta: RequestClientMetadata,
): Promise<EncounterTriageView> {
  const encounterId = uuidSchema.parse(rawEncounterId);
  const input = recordTriageInputSchema.parse(rawInput);
  const now = new Date();

  return scope.run(async (tx) => {
    // Lock first, then read: a concurrent first save becomes an update, a concurrent start or
    // signature a 409. Lock order level 2 (src/db/row-locks.ts), like every encounter write.
    if ((await lockEncounter(tx, encounterId)) === null) {
      throw new EncounterNotFoundError(encounterId);
    }
    const encounter = await loadTriageEncounter(tx, encounterId);
    const [existing] = await tx
      .select({ id: encounterTriages.id, lockedAt: encounterTriages.lockedAt })
      .from(encounterTriages)
      .where(eq(encounterTriages.encounterId, encounterId))
      .limit(1);
    await authorizeTriage(tx, actor, existing === undefined ? "create" : "update");
    if (
      (encounter.status !== "WAITING" && encounter.status !== "CALLED") ||
      (existing !== undefined && existing.lockedAt !== null)
    ) {
      throw new TriageLockedError(encounterId);
    }
    // A waiting encounter from another day is outside the reception window.
    const chart = await openTriageChart(tx, actor, encounter, now);

    let triageId: string;
    if (existing === undefined) {
      const [created] = await tx
        .insert(encounterTriages)
        .values({
          encounterId,
          patientId: encounter.patientId,
          chiefComplaint: input.chiefComplaint,
          recordedByUserId: actor.userId,
          recordedAt: now,
          updatedAt: now,
        })
        .returning({ id: encounterTriages.id });
      if (created === undefined) {
        throw new Error("Triage insert returned no row");
      }
      triageId = created.id;
    } else {
      triageId = existing.id;
      await tx
        .update(encounterTriages)
        .set({ chiefComplaint: input.chiefComplaint, updatedAt: now })
        .where(eq(encounterTriages.id, triageId));
    }

    const current = (await selectCurrentTriageValues(tx, [triageId])).get(triageId);
    // `vitalSigns` is the whole form: a value left out of it was cleared. Without it, none changes.
    const vitals = input.vitalSigns;
    const rows = [];
    for (const code of VITAL_SIGN_CODES) {
      const definition = VITAL_SIGN_DEFINITIONS[code];
      const value =
        vitals === undefined ? previousValueOf(current, code) : (vitals[definition.field] ?? null);
      const previous = current?.get(code);
      if (value === (previous?.value ?? null)) {
        continue;
      }
      // A cleared value is a retraction: a row without value that supersedes the measured one.
      rows.push({
        patientId: encounter.patientId,
        encounterId,
        triageId,
        code,
        value,
        unit: definition.ucum,
        measuredAt: now,
        source: "TRIAGE" as const,
        recordedByUserId: actor.userId,
        supersedesId: previous?.id ?? null,
      });
    }
    if (rows.length > 0) {
      await tx.insert(observations).values(rows);
    }

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: actorRoleOf(actor),
      action: existing === undefined ? "TRIAGE_RECORDED" : "TRIAGE_UPDATED",
      resourceType: "encounter_triage",
      resourceId: triageId,
      patientId: encounter.patientId,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: {
        encounterId,
        measurementCount: rows.length,
        correctionCount: rows.filter((row) => row.supersedesId !== null && row.value !== null)
          .length,
        removedCount: rows.filter((row) => row.value === null).length,
        ...chartAccessAuditMetadata(chart),
      },
    });
    await emitQueueNotification(tx, {
      type: "TRIAGE_RECORDED",
      encounterId,
      professionalId: encounter.professionalId,
      roomId: encounter.roomId,
      status: encounter.status,
      version: encounter.version,
      timestamp: now.toISOString(),
    });

    const view = await loadTriageView(tx, encounterId);
    if (view === null) {
      throw new Error("Triage disappeared inside its own transaction");
    }
    return view;
  });
}
