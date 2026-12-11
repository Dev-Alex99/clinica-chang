import { eq, max } from "drizzle-orm";
import { z } from "zod";
import { lockEncounter, lockImmunotherapyCourse } from "@/db/row-locks";
import {
  immunotherapyCourses,
  immunotherapyDoseReactions,
  immunotherapyDoses,
  specialties,
} from "@/db/schema";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { chartAccessAuditMetadata, openPatientChart } from "@/lib/clinical/chart-access";
import { ClinicalValidationError } from "@/lib/clinical/clinical-errors";
import { EncounterNotFoundError } from "@/lib/encounters/encounter-errors";
import {
  ImmunotherapyCourseClosedError,
  ImmunotherapyCourseNotFoundError,
  ImmunotherapyCoursePausedError,
  ImmunotherapyDoseNotFoundError,
  ImmunotherapyEncounterMismatchError,
  ImmunotherapyEncounterNotInProgressError,
  ImmunotherapyLateReactionRecordedError,
  ImmunotherapyNotAvailableError,
  ImmunotherapyReactionNotRecordedError,
  ImmunotherapyReactionRecordedError,
} from "./immunotherapy-errors";
import { actorRoleOf, loadCourseView, requireImmunotherapyClinician } from "./immunotherapy-read";
import { observationEndsAt } from "./immunotherapy-schedule";
import {
  recordImmunotherapyDoseInputSchema,
  recordImmunotherapyReactionInputSchema,
} from "./immunotherapy-schemas";
import type {
  ImmunotherapyDoseView,
  RecordImmunotherapyDoseInput,
  RecordImmunotherapyReactionInput,
} from "./immunotherapy-schemas";
import { CLOSED_IMMUNOTHERAPY_COURSE_STATUSES } from "./immunotherapy-vocabulary";
import type { ImmunotherapyReactionOnset } from "./immunotherapy-vocabulary";
import { parseCourseId } from "./immunotherapy-service";

const doseIdSchema = z.string().uuid();

/** How far back the doctor may date an application (a dose recorded after the fact). */
const MAX_BACKDATING_MS = 6 * 60 * 60 * 1000;
/** Clock skew tolerated between the doctor's device and the server. */
const CLOCK_SKEW_MS = 2 * 60 * 1000;

async function doseView(
  tx: TenantTx,
  courseId: string,
  doseId: string,
): Promise<ImmunotherapyDoseView> {
  const course = await loadCourseView(tx, courseId);
  const dose = course.doses.find((item) => item.id === doseId);
  if (dose === undefined) {
    throw new Error("Immunotherapy dose disappeared inside its own transaction");
  }
  return dose;
}

function administrationTime(raw: string | undefined, now: Date, checkedInAt: Date): Date {
  if (raw === undefined) {
    return now;
  }
  const at = new Date(raw);
  if (at.getTime() > now.getTime() + CLOCK_SKEW_MS) {
    throw new ClinicalValidationError("O horário da aplicação não pode estar no futuro.");
  }
  if (at.getTime() < now.getTime() - MAX_BACKDATING_MS || at.getTime() < checkedInAt.getTime()) {
    throw new ClinicalValidationError("O horário da aplicação deve ser deste atendimento.");
  }
  return at;
}

/**
 * Records one application of the course in the doctor's own consultation of its patient (spec 04,
 * D7, OD8): numbered after the course's last dose, with the lot, concentration and phase in force,
 * and `observation_ends_at` 30 minutes later (pending clinical validation). The course is locked
 * (level 4, after the encounter at level 2), so two simultaneous applications never share a number
 * and an application racing the course's completion answers 409. `IMMUNOTHERAPY_DOSE_RECORDED`.
 */
export async function recordImmunotherapyDose(
  scope: TenantScope,
  actor: AuthActor,
  rawCourseId: string,
  rawInput: RecordImmunotherapyDoseInput,
  clientMeta: RequestClientMetadata,
): Promise<ImmunotherapyDoseView> {
  const professionalId = requireImmunotherapyClinician(actor, "create");
  const courseId = parseCourseId(rawCourseId);
  const input = recordImmunotherapyDoseInputSchema.parse(rawInput);
  const now = new Date();

  return scope.run(async (tx) => {
    const [found] = await tx
      .select({ patientId: immunotherapyCourses.patientId })
      .from(immunotherapyCourses)
      .where(eq(immunotherapyCourses.id, courseId))
      .limit(1);
    if (found === undefined) {
      throw new ImmunotherapyCourseNotFoundError(courseId);
    }
    const chart = await openPatientChart(tx, actor, found.patientId);

    const locked = await lockEncounter(tx, input.encounterId);
    if (locked === null) {
      throw new EncounterNotFoundError(input.encounterId);
    }
    const encounter = locked.row;
    const [specialty] = await tx
      .select({ recordDomain: specialties.recordDomain })
      .from(specialties)
      .where(eq(specialties.id, encounter.specialtyId))
      .limit(1);
    if (specialty?.recordDomain === "PSYCHOLOGY") {
      throw new ImmunotherapyNotAvailableError(encounter.id);
    }
    if (encounter.patientId !== found.patientId || encounter.professionalId !== professionalId) {
      throw new ImmunotherapyEncounterMismatchError(encounter.id);
    }
    if (encounter.status !== "CALLED" && encounter.status !== "IN_PROGRESS") {
      throw new ImmunotherapyEncounterNotInProgressError(encounter.id);
    }

    const course = await lockImmunotherapyCourse(tx, courseId);
    if (course === null) {
      throw new ImmunotherapyCourseNotFoundError(courseId);
    }
    if (CLOSED_IMMUNOTHERAPY_COURSE_STATUSES.includes(course.status)) {
      throw new ImmunotherapyCourseClosedError(courseId);
    }
    if (course.status === "PAUSED") {
      throw new ImmunotherapyCoursePausedError(courseId);
    }
    const administeredAt = administrationTime(input.administeredAt, now, encounter.checkedInAt);

    const [last] = await tx
      .select({ number: max(immunotherapyDoses.doseNumber) })
      .from(immunotherapyDoses)
      .where(eq(immunotherapyDoses.courseId, courseId));
    const [created] = await tx
      .insert(immunotherapyDoses)
      .values({
        courseId,
        patientId: course.patientId,
        encounterId: encounter.id,
        doseNumber: (last?.number ?? 0) + 1,
        administeredAt,
        doseMl: input.doseMl,
        arm: input.arm,
        lotNumber: course.lotNumber,
        concentration: course.concentration,
        phase: course.phase,
        administeredByProfessionalId: professionalId,
        recordedByUserId: actor.userId,
        observationEndsAt: observationEndsAt(administeredAt),
      })
      .returning({ id: immunotherapyDoses.id });
    if (created === undefined) {
      throw new Error("Immunotherapy dose insert returned no row");
    }
    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: actorRoleOf(actor),
      action: "IMMUNOTHERAPY_DOSE_RECORDED",
      resourceType: "immunotherapy_dose",
      resourceId: created.id,
      patientId: course.patientId,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: { courseId, encounterId: encounter.id, ...chartAccessAuditMetadata(chart) },
    });
    return doseView(tx, courseId, created.id);
  });
}

/**
 * Records the reaction to a dose as an event row (`IMMUNOTHERAPY_DOSE_REACTION_RECORDED`), never an
 * UPDATE of the dose: `NONE` with one click, `LOCAL` or `SYSTEMIC` with the doctor's description
 * (grading pending clinical validation). One per dose: a second answers 409. A `LATE` reaction
 * (`IMMUNOTHERAPY_DOSE_LATE_REACTION_RECORDED`, ticket 21, A11) follows the immediate one, once.
 */
export async function recordImmunotherapyReaction(
  scope: TenantScope,
  actor: AuthActor,
  rawDoseId: string,
  rawInput: RecordImmunotherapyReactionInput,
  clientMeta: RequestClientMetadata,
): Promise<ImmunotherapyDoseView> {
  requireImmunotherapyClinician(actor, "create");
  const parsedId = doseIdSchema.safeParse(rawDoseId);
  if (!parsedId.success) {
    throw new ImmunotherapyDoseNotFoundError(rawDoseId);
  }
  const doseId = parsedId.data;
  const input = recordImmunotherapyReactionInputSchema.parse(rawInput);

  return scope.run(async (tx) => {
    const [dose] = await tx
      .select({ courseId: immunotherapyDoses.courseId, patientId: immunotherapyDoses.patientId })
      .from(immunotherapyDoses)
      .where(eq(immunotherapyDoses.id, doseId))
      .limit(1);
    if (dose === undefined) {
      throw new ImmunotherapyDoseNotFoundError(doseId);
    }
    const chart = await openPatientChart(tx, actor, dose.patientId);
    // Level 4: two reactions to the same dose (the home and the workspace) run one after the other.
    await lockImmunotherapyCourse(tx, dose.courseId);
    const onset = input.onset ?? "IMMEDIATE";
    const recorded = await tx
      .select({ onset: immunotherapyDoseReactions.onset })
      .from(immunotherapyDoseReactions)
      .where(eq(immunotherapyDoseReactions.doseId, doseId));
    const has = (wanted: ImmunotherapyReactionOnset) =>
      recorded.some((row) => row.onset === wanted);
    if (onset === "IMMEDIATE" && has("IMMEDIATE")) {
      throw new ImmunotherapyReactionRecordedError(doseId);
    }
    if (onset === "LATE" && !has("IMMEDIATE")) {
      throw new ImmunotherapyReactionNotRecordedError(doseId);
    }
    if (onset === "LATE" && has("LATE")) {
      throw new ImmunotherapyLateReactionRecordedError(doseId);
    }
    const [created] = await tx
      .insert(immunotherapyDoseReactions)
      .values({
        doseId,
        patientId: dose.patientId,
        onset,
        grade: input.grade,
        detail: input.grade === "NONE" ? null : (input.detail ?? null),
        recordedByUserId: actor.userId,
      })
      .returning({ id: immunotherapyDoseReactions.id });
    if (created === undefined) {
      throw new Error("Immunotherapy reaction insert returned no row");
    }
    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: actorRoleOf(actor),
      action:
        onset === "LATE"
          ? "IMMUNOTHERAPY_DOSE_LATE_REACTION_RECORDED"
          : "IMMUNOTHERAPY_DOSE_REACTION_RECORDED",
      resourceType: "immunotherapy_dose",
      resourceId: doseId,
      patientId: dose.patientId,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: { reactionId: created.id, ...chartAccessAuditMetadata(chart) },
    });
    return doseView(tx, dose.courseId, doseId);
  });
}
