import { and, asc, eq, inArray } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import {
  immunotherapyCourses,
  immunotherapyDoseReactions,
  immunotherapyDoses,
  professionals,
  users,
} from "@/db/schema";
import type { ImmunotherapyCourse } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { Action } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import { isDoctorWithCrm } from "@/lib/consents/consent-access";
import { nextImmunotherapyDoseDate } from "./immunotherapy-schedule";
import type { ImmunotherapyCourseView, ImmunotherapyDoseView } from "./immunotherapy-schemas";

/**
 * Only a physician with an active CRM reads or writes immunotherapy (spec 04, D1 and OD8): the
 * doctor applies the injections, there is no nursing role, and reception never sees it.
 */
export function requireImmunotherapyClinician(actor: AuthActor, action: Action): string {
  if (!isDoctorWithCrm(actor) || actor.professionalId === null) {
    throw new AuthorizationError({
      actorId: actor.userId,
      resource: "clinical_records",
      action,
      userMessagePtBr: "Apenas médicos registram e consultam a imunoterapia.",
    });
  }
  return actor.professionalId;
}

export function actorRoleOf(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

type ReactionRow = typeof immunotherapyDoseReactions.$inferSelect;

function reactionView(reaction: ReactionRow | null): ImmunotherapyDoseView["reaction"] {
  return reaction === null
    ? null
    : {
        grade: reaction.grade,
        detail: reaction.detail,
        recordedAt: reaction.recordedAt.toISOString(),
      };
}

/** The doses (oldest first) of `courseIds`, each with its immediate and late reaction and who applied it. */
async function loadDoseViews(
  tx: TenantTx,
  courseIds: readonly string[],
): Promise<ImmunotherapyDoseView[]> {
  if (courseIds.length === 0) {
    return [];
  }
  const late = alias(immunotherapyDoseReactions, "late_reaction");
  const rows = await tx
    .select({
      dose: immunotherapyDoses,
      reaction: immunotherapyDoseReactions,
      lateReaction: late,
      administeredByName: users.fullName,
    })
    .from(immunotherapyDoses)
    .innerJoin(professionals, eq(professionals.id, immunotherapyDoses.administeredByProfessionalId))
    .innerJoin(users, eq(users.id, professionals.userId))
    .leftJoin(
      immunotherapyDoseReactions,
      and(
        eq(immunotherapyDoseReactions.doseId, immunotherapyDoses.id),
        eq(immunotherapyDoseReactions.onset, "IMMEDIATE"),
      ),
    )
    .leftJoin(late, and(eq(late.doseId, immunotherapyDoses.id), eq(late.onset, "LATE")))
    .where(inArray(immunotherapyDoses.courseId, [...courseIds]))
    .orderBy(asc(immunotherapyDoses.courseId), asc(immunotherapyDoses.doseNumber));
  return rows.map(({ dose, reaction, lateReaction, administeredByName }) => ({
    id: dose.id,
    courseId: dose.courseId,
    encounterId: dose.encounterId,
    doseNumber: dose.doseNumber,
    administeredAt: dose.administeredAt.toISOString(),
    doseMl: dose.doseMl,
    arm: dose.arm,
    lotNumber: dose.lotNumber,
    concentration: dose.concentration,
    phase: dose.phase,
    administeredByName,
    observationEndsAt: dose.observationEndsAt.toISOString(),
    reaction: reactionView(reaction),
    lateReaction: reactionView(lateReaction),
  }));
}

function lastDoseAt(doses: readonly ImmunotherapyDoseView[]): Date | null {
  const last = doses.at(-1);
  return last === undefined ? null : new Date(last.administeredAt);
}

/** The courses matching `where` (oldest first), with their doses and next date. */
export async function loadCourseViews(
  tx: TenantTx,
  where: SQL,
): Promise<ImmunotherapyCourseView[]> {
  const courses = await tx
    .select()
    .from(immunotherapyCourses)
    .where(where)
    .orderBy(asc(immunotherapyCourses.createdAt));
  const doses = await loadDoseViews(
    tx,
    courses.map((course) => course.id),
  );
  return courses.map((course) =>
    courseView(
      course,
      doses.filter((dose) => dose.courseId === course.id),
    ),
  );
}

export function courseView(
  course: ImmunotherapyCourse,
  doses: readonly ImmunotherapyDoseView[],
): ImmunotherapyCourseView {
  return {
    id: course.id,
    patientId: course.patientId,
    allergens: course.allergens,
    manufacturer: course.manufacturer,
    lotNumber: course.lotNumber,
    concentration: course.concentration,
    phase: course.phase,
    scheduleDescription: course.scheduleDescription,
    intervalDays: course.intervalDays,
    status: course.status,
    createdAt: course.createdAt.toISOString(),
    updatedAt: course.updatedAt.toISOString(),
    nextDoseDate: nextImmunotherapyDoseDate({
      status: course.status,
      intervalDays: course.intervalDays,
      lastDoseAt: lastDoseAt(doses),
    }),
    doses: [...doses],
  };
}

/** One course with its doses, read inside the writer's transaction. */
export async function loadCourseView(
  tx: TenantTx,
  courseId: string,
): Promise<ImmunotherapyCourseView> {
  const [view] = await loadCourseViews(tx, eq(immunotherapyCourses.id, courseId));
  if (view === undefined) {
    throw new Error("Immunotherapy course disappeared inside its own transaction");
  }
  return view;
}
