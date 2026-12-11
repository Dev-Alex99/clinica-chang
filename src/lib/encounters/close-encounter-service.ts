import { and, asc, eq, gte, inArray, lt, sql } from "drizzle-orm";
import { z } from "zod";
import { logger } from "@/lib/logger";
import { lockEncounter, lockProfessionalQueue } from "@/db/row-locks";
import { clinicalRecords, encounters, patients, specialties } from "@/db/schema";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { formatDateInClinicTimezone } from "@/lib/appointments/appointment-schemas";
import { assertAuthorized, AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { openEncounterChart } from "@/lib/clinical/chart-access";
import { ClinicalValidationError } from "@/lib/clinical/clinical-errors";
import { signClinicalRecordInTx } from "@/lib/clinical/clinical-sign";
import { promoteRecordCodeInTx } from "@/lib/clinical/promote-condition-service";
import { createReferralInTx } from "@/lib/referrals/referral-service";
import {
  EncounterNotFoundError,
  EncounterValidationError,
  OptimisticLockError,
} from "./encounter-errors";
import { transitionEncounterInTx } from "./encounter-transition";

/** Audit `via` of the signature and the transitions the one-click close makes. */
export const ONE_CLICK_CLOSE_VIA = "ONE_CLICK_CLOSE";

const BAHIA_UTC_OFFSET = "-03:00";
const DAY_MS = 24 * 60 * 60 * 1000;

export const closeEncounterInputSchema = z.object({
  /** Optimistic lock of the draft being signed. */
  recordExpectedUpdatedAt: z
    .string()
    .datetime({ offset: true, message: "Versão do prontuário inválida." }),
  encounterVersion: z.number().int().positive(),
  /** Creates a `RETURN_SUGGESTION` for the reception; `null` suggests no return. */
  followUp: z
    .object({
      days: z
        .number()
        .int("Dias de retorno deve ser um número inteiro.")
        .min(1, "Dias de retorno deve ser maior que zero.")
        .max(3650, "Dias de retorno deve ser no máximo 3650."),
    })
    .nullable(),
  promotePrimaryCid: z.boolean(),
  callNext: z.boolean(),
});

export type CloseEncounterInput = z.input<typeof closeEncounterInputSchema>;

export interface CalledPatient {
  readonly encounterId: string;
  readonly queueNumber: string;
  readonly patientDisplayName: string;
}

export interface CloseEncounterResult {
  readonly encounter: {
    readonly id: string;
    readonly status: "FINISHED";
    readonly version: number;
  };
  readonly nextCalled: CalledPatient | null;
  /**
   * The close committed but calling the next patient failed (review I9): the client must not
   * report "nobody waiting", only that the record is signed and the next call has to be repeated.
   */
  readonly callNextFailed: boolean;
}

const encounterIdSchema = z.string().uuid();

function parseEncounterId(rawId: string): string {
  const parsed = encounterIdSchema.safeParse(rawId);
  if (!parsed.success) {
    throw new EncounterValidationError(
      "Invalid encounter ID format",
      "Identificador de atendimento inválido.",
    );
  }
  return parsed.data;
}

function requireProfessionalId(actor: AuthActor): string {
  if (actor.professionalId === null || actor.professionalId.trim().length === 0) {
    throw new AuthorizationError({
      actorId: actor.userId,
      resource: "encounters",
      action: "update",
      userMessagePtBr: "Profissional sem registro ativo no conselho para esta operação.",
    });
  }
  return actor.professionalId;
}

async function closeInTx(
  tx: TenantTx,
  actor: AuthActor,
  professionalId: string,
  encounterId: string,
  input: z.output<typeof closeEncounterInputSchema>,
  clientMeta: RequestClientMetadata,
): Promise<CloseEncounterResult["encounter"]> {
  // Lock order level 2 (src/db/row-locks.ts): the encounter before its record, triage and patient.
  if ((await lockEncounter(tx, encounterId)) === null) {
    throw new EncounterNotFoundError(encounterId);
  }
  const [encounter] = await tx
    .select({
      id: encounters.id,
      patientId: encounters.patientId,
      professionalId: encounters.professionalId,
      specialtyId: encounters.specialtyId,
      version: encounters.version,
      recordDomain: specialties.recordDomain,
    })
    .from(encounters)
    .innerJoin(specialties, eq(encounters.specialtyId, specialties.id))
    .where(eq(encounters.id, encounterId))
    .limit(1);
  if (encounter === undefined) {
    throw new EncounterNotFoundError(encounterId);
  }
  assertAuthorized(actor, "encounters", "update", {
    recordOwnerProfessionalId: encounter.professionalId,
  });
  if (encounter.recordDomain === "PSYCHOLOGY") {
    throw new ClinicalValidationError(
      "A sessão de Psicologia é assinada e finalizada no fluxo próprio.",
    );
  }
  // The encounter's own professional with chart access, or a GRANT (ticket 20).
  const chart = await openEncounterChart(tx, actor, encounter.id);
  if (chart === undefined) {
    throw new EncounterNotFoundError(encounterId);
  }
  if (encounter.version !== input.encounterVersion) {
    throw new OptimisticLockError(encounter.id, input.encounterVersion);
  }

  const [record] = await tx
    .select({ id: clinicalRecords.id })
    .from(clinicalRecords)
    .where(eq(clinicalRecords.encounterId, encounter.id))
    .limit(1);
  if (record === undefined) {
    throw new ClinicalValidationError(
      "Salve o prontuário antes de assinar e finalizar o atendimento.",
    );
  }

  // 1–2. The signature, with the consultation's vital sign measurements.
  const signed = await signClinicalRecordInTx(tx, actor, chart, record.id, {
    clientMeta,
    expectedUpdatedAt: input.recordExpectedUpdatedAt,
    via: ONE_CLICK_CLOSE_VIA,
  });

  // 3. The primary CID as an active problem.
  if (input.promotePrimaryCid) {
    if (signed.primaryCid10Code === null) {
      throw new ClinicalValidationError(
        "O prontuário não tem CID principal para adicionar aos problemas ativos.",
      );
    }
    await promoteRecordCodeInTx(
      tx,
      actor,
      chart,
      record.id,
      { system: "CID10", code: signed.primaryCid10Code },
      clientMeta,
    );
  }

  // 4. The return suggestion for the reception.
  if (input.followUp !== null) {
    await createReferralInTx(
      tx,
      actor,
      professionalId,
      {
        patientId: encounter.patientId,
        sourceEncounterId: encounter.id,
        kind: "RETURN_SUGGESTION",
        urgency: "SCHEDULED",
        targetSpecialtyId: encounter.specialtyId,
        targetProfessionalId: encounter.professionalId,
        suggestedDays: input.followUp.days,
        notes: null,
      },
      clientMeta,
    );
  }

  // 5. FINISHED, with the appointment sync and the signature requirement.
  const finished = await transitionEncounterInTx(
    tx,
    actor,
    encounter.id,
    { targetStatus: "FINISHED", version: input.encounterVersion },
    clientMeta,
    ONE_CLICK_CLOSE_VIA,
  );
  return { id: finished.id, status: "FINISHED", version: finished.version };
}

function todayBounds(): { readonly start: Date; readonly end: Date } {
  const start = new Date(
    `${formatDateInClinicTimezone(new Date())}T00:00:00.000${BAHIA_UTC_OFFSET}`,
  );
  return { start, end: new Date(start.getTime() + DAY_MS) };
}

/**
 * Calls the professional's next WAITING patient of today, in the order of `Alt+C` (legal priority,
 * then check-in). The row is locked with SKIP LOCKED, so a patient another close or user is
 * calling at the same moment is skipped for the next one. `null` when nobody waits, or when the
 * doctor already has a patient of today called or in consultation (another tab closed first).
 */
async function callNextWaiting(
  scope: TenantScope,
  actor: AuthActor,
  clientMeta: RequestClientMetadata,
): Promise<CalledPatient | null> {
  assertAuthorized(actor, "encounters", "update");
  const professionalId = requireProfessionalId(actor);
  const { start, end } = todayBounds();
  const priorityRank = sql`CASE ${encounters.priorityLevel} WHEN 'URGENT' THEN 0 WHEN 'PRIORITY_LEGAL' THEN 1 ELSE 2 END`;

  return scope.run(async (tx) => {
    // Review I6: one call at a time per doctor, and none while a called or started patient waits.
    await lockProfessionalQueue(tx, professionalId);
    const [busy] = await tx
      .select({ id: encounters.id })
      .from(encounters)
      .where(
        and(
          eq(encounters.professionalId, professionalId),
          inArray(encounters.status, ["CALLED", "IN_PROGRESS"]),
          gte(encounters.checkedInAt, start),
          lt(encounters.checkedInAt, end),
        ),
      )
      .limit(1);
    if (busy !== undefined) {
      return null;
    }
    const [next] = await tx
      .select({
        id: encounters.id,
        version: encounters.version,
        queueNumber: encounters.queueNumber,
        fullName: patients.fullName,
        socialName: patients.socialName,
      })
      .from(encounters)
      .innerJoin(patients, eq(encounters.patientId, patients.id))
      .where(
        and(
          eq(encounters.professionalId, professionalId),
          eq(encounters.status, "WAITING"),
          gte(encounters.checkedInAt, start),
          lt(encounters.checkedInAt, end),
        ),
      )
      .orderBy(priorityRank, asc(encounters.checkedInAt), asc(encounters.id))
      .for("update", { of: encounters, skipLocked: true })
      .limit(1);
    if (next === undefined) {
      return null;
    }
    await transitionEncounterInTx(
      tx,
      actor,
      next.id,
      { targetStatus: "CALLED", version: next.version },
      clientMeta,
      ONE_CLICK_CLOSE_VIA,
    );
    const socialName = next.socialName?.trim() ?? "";
    return {
      encounterId: next.id,
      queueNumber: next.queueNumber,
      patientDisplayName: socialName.length > 0 ? socialName : next.fullName,
    };
  });
}

/**
 * "Assinar, finalizar e chamar próximo" (spec 03, D10): signs the draft, records its measurements,
 * promotes the primary CID, suggests the return and finishes the encounter in ONE transaction, so
 * a failure at any step leaves nothing signed. After the commit, calls the next patient.
 */
export async function closeEncounter(
  scope: TenantScope,
  actor: AuthActor,
  rawEncounterId: string,
  rawInput: CloseEncounterInput,
  clientMeta: RequestClientMetadata,
): Promise<CloseEncounterResult> {
  assertAuthorized(actor, "clinical_records", "sign");
  assertAuthorized(actor, "encounters", "update");
  const professionalId = requireProfessionalId(actor);
  const encounterId = parseEncounterId(rawEncounterId);
  const input = closeEncounterInputSchema.parse(rawInput);

  const encounter = await scope.run((tx) =>
    closeInTx(tx, actor, professionalId, encounterId, input, clientMeta),
  );
  if (!input.callNext) {
    return { encounter, nextCalled: null, callNextFailed: false };
  }
  try {
    return {
      encounter,
      nextCalled: await callNextWaiting(scope, actor, clientMeta),
      callNextFailed: false,
    };
  } catch (error: unknown) {
    // The record is already signed and the encounter finished: answering 500 would tell the doctor
    // the close failed. Report the close, and the failed call apart; no PII in the log.
    logger.error("Calling the next patient failed after the encounter was closed", {
      route: "closeEncounter",
      actorId: actor.userId,
      errorName: error instanceof Error ? error.name : "UnknownError",
    });
    return { encounter, nextCalled: null, callNextFailed: true };
  }
}
