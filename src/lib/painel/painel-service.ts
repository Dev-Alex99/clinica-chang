import { and, desc, eq, gte, inArray, isNotNull, lte } from "drizzle-orm";
import { clinics, encounters, patients, rooms } from "@/db/schema";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { AuthorizationError } from "@/lib/auth/rbac";
import { hasAnyRole } from "@/lib/auth/roles";
import type { AuthActor, Role } from "@/lib/auth/roles";
import { isTvDeviceStillPaired, touchTvDeviceLastSeen } from "@/lib/painel/tv-device-service";
import type { ClinicTvDevice } from "@/lib/painel/tv-device-service";

const PAINEL_ALLOWED_ROLES: readonly Role[] = ["SECRETARY", "ADMIN", "DOCTOR", "PSYCHOLOGIST"];

const PAINEL_CALL_STATUSES = ["CALLED", "IN_PROGRESS", "FINISHED"] as const;
export type PainelCallStatus = (typeof PAINEL_CALL_STATUSES)[number];

const PAINEL_MAX_CALLS = 6;

/**
 * Privacy-safe projection for the waiting room TV panel.
 * NEVER exposes specialty (protecting psychology privacy), CPF, CNS, or clinical info.
 */
export interface PainelCallItem {
  readonly id: string;
  readonly queueNumber: string;
  readonly fullDisplayName: string;
  readonly privacyDisplayName: string;
  readonly roomName: string;
  readonly status: PainelCallStatus;
  readonly calledAt: Date;
}

export interface PainelCallsPayload {
  readonly dateBahia: string;
  /** False unless the clinic opted in; full names are then never sent to the panel. */
  readonly fullNamesAllowed: boolean;
  readonly currentCall: PainelCallItem | null;
  readonly recentCalls: readonly PainelCallItem[];
}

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

  // America/Bahia is permanently UTC-03:00 (no DST)
  const startUtc = new Date(`${dateBahia}T00:00:00.000-03:00`);
  const endUtc = new Date(`${dateBahia}T23:59:59.999-03:00`);

  return { dateBahia, startUtc, endUtc };
}

/**
 * Formats a patient display name into a privacy-safe TV panel label, e.g.:
 * "Maria Clara Costa" -> "Maria C."
 * "Maria Costa" -> "Maria C."
 * "Maria" -> "Maria"
 */
export function formatPrivacyDisplayName(displayName: string): string {
  const tokens = displayName
    .trim()
    .split(/\s+/)
    .filter((token) => token.length > 0);

  const first = tokens[0];
  if (first === undefined) {
    return "";
  }

  if (tokens.length === 1) {
    return first;
  }

  const last = tokens[tokens.length - 1];
  const lastInitial = last !== undefined ? Array.from(last)[0] : undefined;
  if (lastInitial === undefined) {
    return first;
  }

  return `${first} ${lastInitial.toLocaleUpperCase("pt-BR")}.`;
}

function isPainelCallStatus(status: string): status is PainelCallStatus {
  return status === "CALLED" || status === "IN_PROGRESS" || status === "FINISHED";
}

async function queryPainelCalls(tx: TenantTx, now: Date): Promise<PainelCallsPayload> {
  const { dateBahia, startUtc, endUtc } = getTodayBahiaUtcRange(now);

  const rows = await tx
    .select({
      id: encounters.id,
      queueNumber: encounters.queueNumber,
      patientFullName: patients.fullName,
      patientSocialName: patients.socialName,
      roomName: rooms.namePt,
      status: encounters.status,
      calledAt: encounters.calledAt,
    })
    .from(encounters)
    .innerJoin(patients, eq(encounters.patientId, patients.id))
    .innerJoin(rooms, eq(encounters.roomId, rooms.id))
    .where(
      and(
        isNotNull(encounters.calledAt),
        gte(encounters.calledAt, startUtc),
        lte(encounters.calledAt, endUtc),
        inArray(encounters.status, [...PAINEL_CALL_STATUSES]),
      ),
    )
    .orderBy(desc(encounters.calledAt))
    .limit(PAINEL_MAX_CALLS);

  const [clinicRow] = await tx
    .select({ tvShowFullNamesEnabled: clinics.tvShowFullNamesEnabled })
    .from(clinics)
    .where(eq(clinics.id, tx.__tenant))
    .limit(1);

  // A waiting-room screen is public: full names require an explicit clinic decision (LGPD).
  const fullNamesAllowed = clinicRow?.tvShowFullNamesEnabled ?? false;
  const items: PainelCallItem[] = [];
  for (const row of rows) {
    if (row.calledAt === null || !isPainelCallStatus(row.status)) {
      continue;
    }

    const socialName = row.patientSocialName?.trim();
    const fullDisplayName =
      socialName !== undefined && socialName.length > 0 ? socialName : row.patientFullName.trim();

    items.push({
      id: row.id,
      queueNumber: row.queueNumber,
      fullDisplayName: fullNamesAllowed
        ? fullDisplayName
        : formatPrivacyDisplayName(fullDisplayName),
      privacyDisplayName: formatPrivacyDisplayName(fullDisplayName),
      roomName: row.roomName,
      status: row.status,
      calledAt: row.calledAt,
    });
  }

  const currentCall = items[0] ?? null;
  const recentCalls = items.slice(1);

  return {
    dateBahia,
    fullNamesAllowed,
    currentCall,
    recentCalls,
  };
}

/**
 * Queries today's (`America/Bahia`) called encounters for the clinic TV panel.
 * Allowed for authenticated clinic staff (`SECRETARY`, `ADMIN`, `DOCTOR`, `PSYCHOLOGIST`).
 * Never exposes specialty, CPF, CNS, or any clinical/psychological information.
 */
export async function getPainelCalls(
  scope: TenantScope,
  actor: AuthActor,
  now: Date = new Date(),
): Promise<PainelCallsPayload> {
  if (!hasAnyRole(actor, PAINEL_ALLOWED_ROLES)) {
    throw new AuthorizationError({
      actorId: actor.userId,
      resource: "encounters",
      action: "read",
      userMessagePtBr: "Acesso negado ao painel de chamadas.",
    });
  }

  return scope.run((tx) => queryPainelCalls(tx, now));
}

/**
 * Queries today's (`America/Bahia`) called encounters of the TV's clinic for a waiting-room TV
 * that is still `PAIRED` there, and updates its `lastSeenAt` timestamp.
 */
export async function getPainelCallsForTvDevice(
  device: ClinicTvDevice,
  now: Date = new Date(),
): Promise<PainelCallsPayload> {
  if (device.status !== "PAIRED" || !(await isTvDeviceStillPaired(device))) {
    throw new AuthorizationError({
      actorId: device.id,
      resource: "encounters",
      action: "read",
      userMessagePtBr: "Dispositivo de TV não autorizado para o painel de chamadas.",
    });
  }

  const payload = await device.scope.run((tx) => queryPainelCalls(tx, now));
  await touchTvDeviceLastSeen(device, now);
  return payload;
}
