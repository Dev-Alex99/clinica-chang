import { and, asc, eq, gte, inArray, isNull, lte } from "drizzle-orm";
import { z } from "zod";
import {
  encounters,
  immunotherapyCourses,
  immunotherapyDoseReactions,
  immunotherapyDoses,
  patients,
  specialties,
} from "@/db/schema";
import type { TenantScope } from "@/db/tenant-scope";
import {
  formatDateInClinicTimezone,
  parseClinicRangeBoundary,
} from "@/lib/appointments/appointment-schemas";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { chartAccessAuditMetadata, openEncounterChart } from "@/lib/clinical/chart-access";
import { EncounterNotFoundError } from "@/lib/encounters/encounter-errors";
import { patientDisplayName } from "@/lib/patients/patient-display-name";
import { ImmunotherapyNotAvailableError } from "./immunotherapy-errors";
import { actorRoleOf, loadCourseViews, requireImmunotherapyClinician } from "./immunotherapy-read";
import type { EncounterImmunotherapy, ImmunotherapyObservation } from "./immunotherapy-schemas";

const encounterIdSchema = z.string().uuid();

/**
 * The doses the actor applied today (America/Bahia) whose reaction is still to be recorded, by end
 * of observation: the home's "Em observação até HH:MM" (spec 04, D7). It comes from the server's
 * `observation_ends_at`, so it survives calling the next patient and reloading the page. Ids, the
 * patient's display name and times only, like the inbox; no clinical content, not audited.
 */
export async function listOwnImmunotherapyObservations(
  scope: TenantScope,
  actor: AuthActor,
  now: Date = new Date(),
): Promise<readonly ImmunotherapyObservation[]> {
  const professionalId = requireImmunotherapyClinician(actor, "read");
  const today = formatDateInClinicTimezone(now);
  const rows = await scope.run((tx) =>
    tx
      .select({
        doseId: immunotherapyDoses.id,
        courseId: immunotherapyDoses.courseId,
        patientId: immunotherapyDoses.patientId,
        fullName: patients.fullName,
        socialName: patients.socialName,
        encounterId: immunotherapyDoses.encounterId,
        administeredAt: immunotherapyDoses.administeredAt,
        observationEndsAt: immunotherapyDoses.observationEndsAt,
      })
      .from(immunotherapyDoses)
      .innerJoin(patients, eq(patients.id, immunotherapyDoses.patientId))
      .leftJoin(
        immunotherapyDoseReactions,
        and(
          eq(immunotherapyDoseReactions.doseId, immunotherapyDoses.id),
          eq(immunotherapyDoseReactions.onset, "IMMEDIATE"),
        ),
      )
      .where(
        and(
          eq(immunotherapyDoses.administeredByProfessionalId, professionalId),
          isNull(immunotherapyDoseReactions.id),
          gte(immunotherapyDoses.administeredAt, parseClinicRangeBoundary(today, "start")),
          lte(immunotherapyDoses.administeredAt, parseClinicRangeBoundary(today, "end")),
        ),
      )
      .orderBy(asc(immunotherapyDoses.observationEndsAt), asc(immunotherapyDoses.id)),
  );
  return rows.map((row) => ({
    doseId: row.doseId,
    courseId: row.courseId,
    patientId: row.patientId,
    patientDisplayName: patientDisplayName(row.fullName, row.socialName),
    encounterId: row.encounterId,
    administeredAt: row.administeredAt.toISOString(),
    observationEndsAt: row.observationEndsAt.toISOString(),
  }));
}

/**
 * What the one-click close (spec 03, D10) needs about the encounter's immunotherapy: its doses
 * still without a reaction (warned about, never blocking) and the earliest next date of the
 * courses dosed in it (the proposed return). Audited as `IMMUNOTHERAPY_COURSES_VIEWED` only when
 * the encounter has a dose. A Psychology encounter answers 422.
 */
export async function getEncounterImmunotherapy(
  scope: TenantScope,
  actor: AuthActor,
  rawEncounterId: string,
  clientMeta: RequestClientMetadata,
): Promise<EncounterImmunotherapy> {
  requireImmunotherapyClinician(actor, "read");
  const parsed = encounterIdSchema.safeParse(rawEncounterId);
  if (!parsed.success) {
    throw new EncounterNotFoundError(rawEncounterId);
  }
  const encounterId = parsed.data;
  return scope.run(async (tx) => {
    const [encounter] = await tx
      .select({ patientId: encounters.patientId, recordDomain: specialties.recordDomain })
      .from(encounters)
      .innerJoin(specialties, eq(specialties.id, encounters.specialtyId))
      .where(eq(encounters.id, encounterId))
      .limit(1);
    if (encounter === undefined) {
      throw new EncounterNotFoundError(encounterId);
    }
    // The chart opens first: a doctor without access never learns the encounter is Psychology (review N14).
    const chart = await openEncounterChart(tx, actor, encounterId);
    if (chart === undefined) {
      throw new EncounterNotFoundError(encounterId);
    }
    if (encounter.recordDomain === "PSYCHOLOGY") {
      throw new ImmunotherapyNotAvailableError(encounterId);
    }
    const dosed = await tx
      .selectDistinct({ courseId: immunotherapyDoses.courseId })
      .from(immunotherapyDoses)
      .where(eq(immunotherapyDoses.encounterId, encounterId));
    if (dosed.length === 0) {
      return { pendingReactions: [], nextDoseDate: null };
    }
    const courses = await loadCourseViews(
      tx,
      inArray(
        immunotherapyCourses.id,
        dosed.map((row) => row.courseId),
      ),
    );
    const doses = courses
      .flatMap((course) => course.doses)
      .filter((dose) => dose.encounterId === encounterId);
    const nextDates = courses
      .flatMap((course) => (course.nextDoseDate === null ? [] : [course.nextDoseDate]))
      .sort();
    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: actorRoleOf(actor),
      action: "IMMUNOTHERAPY_COURSES_VIEWED",
      resourceType: "immunotherapy_course",
      resourceId: null,
      patientId: encounter.patientId,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: {
        encounterId,
        courseIds: courses.map((course) => course.id),
        courseCount: courses.length,
        doseCount: doses.length,
        ...chartAccessAuditMetadata(chart),
      },
    });
    return {
      pendingReactions: doses
        .filter((dose) => dose.reaction === null)
        .map((dose) => ({ doseId: dose.id, observationEndsAt: dose.observationEndsAt })),
      nextDoseDate: nextDates[0] ?? null,
    };
  });
}
