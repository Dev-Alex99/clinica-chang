import { and, asc, count, eq, gte, inArray, lte } from "drizzle-orm";
import type { SQL } from "drizzle-orm";
import { appointments, encounters, professionals, rooms, specialties, users } from "@/db/schema";
import type { Room, Specialty } from "@/db/schema";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { assertAuthorized } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";

export interface AdminProfessionalSummary {
  readonly id: string;
  readonly userId: string;
  readonly fullName: string;
  readonly email: string;
  readonly councilType: string;
  readonly councilNumber: string;
  readonly councilUf: string;
  readonly rqeNumber: string | null;
  readonly signatureTitlePt: string;
  readonly defaultRoomId: string | null;
  readonly isActive: boolean;
}

export interface TodayOperationalCounts {
  readonly dateBahia: string;
  readonly totalAppointments: number;
  readonly waiting: number;
  readonly inProgress: number;
  readonly finished: number;
}

export interface AdminOverview {
  readonly specialties: readonly Specialty[];
  readonly rooms: readonly Room[];
  readonly professionals: readonly AdminProfessionalSummary[];
  readonly todayOperationalCounts: TodayOperationalCounts;
}

/**
 * Computes the UTC start and end timestamps corresponding to the current
 * calendar day in `America/Bahia` (UTC-3, no daylight saving time).
 */
function getTodayBahiaUtcRange(now: Date = new Date()): {
  readonly dateBahia: string;
  readonly startUtc: Date;
  readonly endUtc: Date;
} {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Bahia",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);

  const year = parts.find((p) => p.type === "year")?.value ?? "2026";
  const month = parts.find((p) => p.type === "month")?.value ?? "01";
  const day = parts.find((p) => p.type === "day")?.value ?? "01";
  const dateBahia = `${year}-${month}-${day}`;

  // America/Bahia is permanently UTC-03:00
  const startUtc = new Date(`${dateBahia}T00:00:00.000-03:00`);
  const endUtc = new Date(`${dateBahia}T23:59:59.999-03:00`);

  return { dateBahia, startUtc, endUtc };
}

async function countTodayEncounters(
  tx: TenantTx,
  range: { readonly startUtc: Date; readonly endUtc: Date },
  status: SQL,
): Promise<number> {
  const [row] = await tx
    .select({ total: count() })
    .from(encounters)
    .where(
      and(
        gte(encounters.checkedInAt, range.startUtc),
        lte(encounters.checkedInAt, range.endUtc),
        status,
      ),
    );
  return row?.total ?? 0;
}

/**
 * Returns the active clinic's operational configuration and today's aggregate counts
 * (ZERO clinical notes, ZERO psychology data). Strictly `ADMIN`-only. RLS confines every
 * query to the scope's clinic.
 */
export async function getAdminOverview(
  scope: TenantScope,
  actor: AuthActor,
): Promise<AdminOverview> {
  // Strictly ADMIN-only: both `audit_logs:read` (no targetUserId) and `clinic_config:update` require ADMIN
  assertAuthorized(actor, "audit_logs", "read");
  assertAuthorized(actor, "clinic_config", "read");

  const range = getTodayBahiaUtcRange();

  return scope.run(async (tx) => {
    const specialtyRows = await tx.select().from(specialties).orderBy(asc(specialties.namePt));
    const roomRows = await tx.select().from(rooms).orderBy(asc(rooms.code));
    const professionalRows = await tx
      .select({
        id: professionals.id,
        userId: professionals.userId,
        fullName: users.fullName,
        email: users.email,
        councilType: professionals.councilType,
        councilNumber: professionals.councilNumber,
        councilUf: professionals.councilUf,
        rqeNumber: professionals.rqeNumber,
        signatureTitlePt: professionals.signatureTitlePt,
        defaultRoomId: professionals.defaultRoomId,
        isActive: professionals.isActive,
      })
      .from(professionals)
      .innerJoin(users, eq(professionals.userId, users.id))
      .orderBy(asc(users.fullName));
    const [appointmentCount] = await tx
      .select({ total: count() })
      .from(appointments)
      .where(
        and(
          gte(appointments.scheduledStart, range.startUtc),
          lte(appointments.scheduledStart, range.endUtc),
        ),
      );

    return {
      specialties: specialtyRows,
      rooms: roomRows,
      professionals: professionalRows,
      todayOperationalCounts: {
        dateBahia: range.dateBahia,
        totalAppointments: appointmentCount?.total ?? 0,
        waiting: await countTodayEncounters(
          tx,
          range,
          inArray(encounters.status, ["WAITING", "CALLED"]),
        ),
        inProgress: await countTodayEncounters(tx, range, eq(encounters.status, "IN_PROGRESS")),
        finished: await countTodayEncounters(tx, range, eq(encounters.status, "FINISHED")),
      },
    };
  });
}
