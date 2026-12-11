import { and, asc, eq, gte, lte, sql } from "drizzle-orm";
import { z } from "zod";
import { appointments, encounters, patients, specialties, vitalSignMeasurements } from "@/db/schema";
import type { TenantScope } from "@/db/tenant-scope";
import { formatDateInClinicTimezone, parseClinicRangeBoundary } from "@/lib/appointments/appointment-schemas";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import { isDoctorWithCrm, isPsychologistWithCrp } from "@/lib/consents/consent-access";
import { truncateReceptionNote } from "@/lib/encounters/encounter-queue-items";
import { patientDisplayName } from "@/lib/patients/patient-display-name";
import { agendaRangeSchema } from "./agenda-items";
import type { AgendaRange, ProfessionalAgenda } from "./agenda-items";

export const professionalAgendaQuerySchema = z.object({ range: agendaRangeSchema });

export type ProfessionalAgendaQuery = z.input<typeof professionalAgendaQuerySchema>;

/** `YYYY-MM-DD` shifted by `days` calendar days (dates carry no time zone of their own). */
function shiftIsoDate(isoDate: string, days: number): string {
  const date = new Date(`${isoDate}T00:00:00.000Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** First and last clinic day of the range that contains `now`: today, or Monday to Sunday. */
function clinicDaysOf(range: AgendaRange, now: Date): { readonly fromDate: string; readonly toDate: string } {
  const today = formatDateInClinicTimezone(now);
  if (range === "TODAY") {
    return { fromDate: today, toDate: today };
  }
  const weekday = new Date(`${today}T00:00:00.000Z`).getUTCDay();
  const fromDate = shiftIsoDate(today, -((weekday + 6) % 7));
  return { fromDate, toDate: shiftIsoDate(fromDate, 6) };
}

/**
 * The actor's own appointments of today or of this clinic week (America/Bahia), read-only, for
 * the home page (spec 03, D6). Only doctors (CRM) and psychologists (CRP) have an agenda here;
 * the professional is always the actor, so no one reads a colleague's agenda through it.
 */
export async function getProfessionalAgenda(
  scope: TenantScope,
  actor: AuthActor,
  rawQuery: ProfessionalAgendaQuery,
  now: Date = new Date(),
): Promise<ProfessionalAgenda> {
  const professionalId = actor.professionalId;
  if (professionalId === null || !(isDoctorWithCrm(actor) || isPsychologistWithCrp(actor))) {
    throw new AuthorizationError({
      actorId: actor.userId,
      resource: "appointments",
      action: "read",
      userMessagePtBr: "Apenas médicos e psicólogos têm agenda própria.",
    });
  }
  const { range } = professionalAgendaQuerySchema.parse(rawQuery);
  const { fromDate, toDate } = clinicDaysOf(range, now);

  const rows = await scope.run((tx) =>
    tx
      .select({
        appointmentId: appointments.id,
        patientId: appointments.patientId,
        patientFullName: patients.fullName,
        patientSocialName: patients.socialName,
        scheduledStart: appointments.scheduledStart,
        scheduledEnd: appointments.scheduledEnd,
        status: appointments.status,
        appointmentType: appointments.appointmentType,
        receptionNote: appointments.notesReception,
        specialtyName: specialties.namePt,
        hasTriage: sql<boolean>`exists (${tx
            .select({ id: vitalSignMeasurements.id })
            .from(vitalSignMeasurements)
            .innerJoin(encounters, eq(encounters.id, vitalSignMeasurements.encounterId))
            .where(and(eq(encounters.appointmentId, appointments.id), eq(vitalSignMeasurements.source, "TRIAGE")))})`,
      })
      .from(appointments)
      .innerJoin(patients, eq(patients.id, appointments.patientId))
      .innerJoin(specialties, eq(specialties.id, appointments.specialtyId))
      .where(
        and(
          eq(appointments.professionalId, professionalId),
          gte(appointments.scheduledStart, parseClinicRangeBoundary(fromDate, "start")),
          lte(appointments.scheduledStart, parseClinicRangeBoundary(toDate, "end")),
        ),
      )
      .orderBy(asc(appointments.scheduledStart)),
  );

  return {
    range,
    fromDate,
    toDate,
    items: rows.map((row) => ({
      appointmentId: row.appointmentId,
      patientId: row.patientId,
      patientDisplayName: patientDisplayName(row.patientFullName, row.patientSocialName),
      scheduledStart: row.scheduledStart.toISOString(),
      scheduledEnd: row.scheduledEnd.toISOString(),
      status: row.status,
      appointmentType: row.appointmentType,
      receptionNote: truncateReceptionNote(row.receptionNote),
      specialtyName: row.specialtyName,
      hasTriage: row.hasTriage,
    })),
  };
}
