import { eq } from "drizzle-orm";
import { z } from "zod";
import { lockImmunotherapyCourse } from "@/db/row-locks";
import { immunotherapyCourses } from "@/db/schema";
import type { TenantScope } from "@/db/tenant-scope";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { chartAccessAuditMetadata, openPatientChart } from "@/lib/clinical/chart-access";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import {
  ImmunotherapyCourseClosedError,
  ImmunotherapyCourseNotFoundError,
  ImmunotherapyCourseStaleError,
} from "./immunotherapy-errors";
import {
  actorRoleOf,
  loadCourseView,
  loadCourseViews,
  requireImmunotherapyClinician,
} from "./immunotherapy-read";
import {
  startImmunotherapyCourseInputSchema,
  updateImmunotherapyCourseInputSchema,
} from "./immunotherapy-schemas";
import type {
  ImmunotherapyCourseView,
  StartImmunotherapyCourseInput,
  UpdateImmunotherapyCourseInput,
} from "./immunotherapy-schemas";
import { CLOSED_IMMUNOTHERAPY_COURSE_STATUSES } from "./immunotherapy-vocabulary";

const patientIdSchema = z.string().uuid("Identificador de paciente inválido.");
const courseIdSchema = z.string().uuid("Identificador de imunoterapia inválido.");

/** What an update may change; the allergens and the manufacturer make a new course instead. */
const UPDATABLE_FIELDS = [
  "lotNumber",
  "concentration",
  "phase",
  "scheduleDescription",
  "intervalDays",
  "status",
] as const;

function parsePatientId(rawPatientId: string): string {
  const parsed = patientIdSchema.safeParse(rawPatientId);
  if (!parsed.success) {
    throw new PatientNotFoundError(rawPatientId);
  }
  return parsed.data;
}

export function parseCourseId(rawCourseId: string): string {
  const parsed = courseIdSchema.safeParse(rawCourseId);
  if (!parsed.success) {
    throw new ImmunotherapyCourseNotFoundError(rawCourseId);
  }
  return parsed.data;
}

/**
 * The patient's immunotherapy courses with every dose and reaction, audited as
 * `IMMUNOTHERAPY_COURSES_VIEWED` with counts only. 403 for anyone but a doctor; 404 for a patient
 * the clinic does not have; 403 `CHART_ACCESS_REASON_REQUIRED` without chart access.
 */
export async function listImmunotherapyCourses(
  scope: TenantScope,
  actor: AuthActor,
  rawPatientId: string,
  clientMeta: RequestClientMetadata,
): Promise<{ readonly courses: readonly ImmunotherapyCourseView[] }> {
  requireImmunotherapyClinician(actor, "read");
  const patientId = parsePatientId(rawPatientId);
  return scope.run(async (tx) => {
    const chart = await openPatientChart(tx, actor, patientId);
    const courses = await loadCourseViews(tx, eq(immunotherapyCourses.patientId, patientId));
    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: actorRoleOf(actor),
      action: "IMMUNOTHERAPY_COURSES_VIEWED",
      resourceType: "immunotherapy_course",
      resourceId: null,
      patientId,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: {
        courseIds: courses.map((course) => course.id),
        courseCount: courses.length,
        doseCount: courses.reduce((total, course) => total + course.doses.length, 0),
        ...chartAccessAuditMetadata(chart),
      },
    });
    return { courses };
  });
}

/** Starts a course for the patient (`IMMUNOTHERAPY_COURSE_STARTED`), ACTIVE and without doses. */
export async function startImmunotherapyCourse(
  scope: TenantScope,
  actor: AuthActor,
  rawPatientId: string,
  rawInput: StartImmunotherapyCourseInput,
  clientMeta: RequestClientMetadata,
): Promise<ImmunotherapyCourseView> {
  requireImmunotherapyClinician(actor, "create");
  const patientId = parsePatientId(rawPatientId);
  const input = startImmunotherapyCourseInputSchema.parse(rawInput);
  const now = new Date();
  return scope.run(async (tx) => {
    const chart = await openPatientChart(tx, actor, patientId);
    const [created] = await tx
      .insert(immunotherapyCourses)
      .values({
        patientId,
        allergens: input.allergens,
        manufacturer: input.manufacturer,
        lotNumber: input.lotNumber,
        concentration: input.concentration,
        phase: input.phase,
        scheduleDescription: input.scheduleDescription ?? null,
        intervalDays: input.intervalDays,
        startedByUserId: actor.userId,
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: immunotherapyCourses.id });
    if (created === undefined) {
      throw new Error("Immunotherapy course insert returned no row");
    }
    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: actorRoleOf(actor),
      action: "IMMUNOTHERAPY_COURSE_STARTED",
      resourceType: "immunotherapy_course",
      resourceId: created.id,
      patientId,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: { ...chartAccessAuditMetadata(chart) },
    });
    return loadCourseView(tx, created.id);
  });
}

/**
 * Changes a course (`IMMUNOTHERAPY_COURSE_UPDATED`, with the names of the changed fields): a new lot
 * or concentration, the phase and interval, or its status. A COMPLETED or STOPPED course is closed
 * (409); a course changed since the doctor loaded it answers 409 too. Doses already applied keep
 * the lot, concentration and phase they were given with.
 */
export async function updateImmunotherapyCourse(
  scope: TenantScope,
  actor: AuthActor,
  rawCourseId: string,
  rawInput: UpdateImmunotherapyCourseInput,
  clientMeta: RequestClientMetadata,
): Promise<ImmunotherapyCourseView> {
  requireImmunotherapyClinician(actor, "update");
  const courseId = parseCourseId(rawCourseId);
  const { expectedUpdatedAt, ...changes } = updateImmunotherapyCourseInputSchema.parse(rawInput);
  return scope.run(async (tx) => {
    // Lock order level 4 (src/db/row-locks.ts): serialized with the course's doses and reactions.
    const course = await lockImmunotherapyCourse(tx, courseId);
    if (course === null) {
      throw new ImmunotherapyCourseNotFoundError(courseId);
    }
    const chart = await openPatientChart(tx, actor, course.patientId);
    if (CLOSED_IMMUNOTHERAPY_COURSE_STATUSES.includes(course.status)) {
      throw new ImmunotherapyCourseClosedError(courseId);
    }
    if (course.updatedAt.getTime() !== new Date(expectedUpdatedAt).getTime()) {
      throw new ImmunotherapyCourseStaleError(courseId);
    }
    const changedFields = UPDATABLE_FIELDS.filter(
      (field) => changes[field] !== undefined && changes[field] !== course[field],
    );
    if (changedFields.length === 0) {
      return loadCourseView(tx, courseId);
    }
    await tx
      .update(immunotherapyCourses)
      .set({ ...changes, updatedAt: new Date() })
      .where(eq(immunotherapyCourses.id, courseId));
    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: actorRoleOf(actor),
      action: "IMMUNOTHERAPY_COURSE_UPDATED",
      resourceType: "immunotherapy_course",
      resourceId: courseId,
      patientId: course.patientId,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: { changedFields, ...chartAccessAuditMetadata(chart) },
    });
    return loadCourseView(tx, courseId);
  });
}
