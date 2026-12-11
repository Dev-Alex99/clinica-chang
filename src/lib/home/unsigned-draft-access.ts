import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { clinicalRecords, encounters } from "@/db/schema";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { openPatientChart, resolveChartAccess } from "@/lib/clinical/chart-access";
import type { GrantedChartAccess } from "@/lib/clinical/chart-access";
import { insertChartAccessGrant } from "@/lib/clinical/chart-access-service";
import { isDoctorWithCrm, isPsychologistWithCrp } from "@/lib/consents/consent-access";
import {
  EncounterNotFoundError,
  EncounterValidationError,
} from "@/lib/encounters/encounter-errors";
import { selectUnsignedPsychologySessions } from "@/lib/psychology/psychology-inbox";

export interface UnsignedDraftAccess {
  readonly patientId: string;
  /** The chart access the professional now holds. */
  readonly basis: GrantedChartAccess["basis"];
}

const encounterIdSchema = z.string().uuid();

/** Whether the encounter holds the professional's own record still in DRAFT, in their domain. */
async function hasOwnUnsignedDraft(
  tx: TenantTx,
  actor: AuthActor,
  professionalId: string,
  encounterId: string,
): Promise<boolean> {
  if (isPsychologistWithCrp(actor)) {
    // Read inside the psychologist's own RLS scope; no session content is read.
    const sessions = await selectUnsignedPsychologySessions(tx, professionalId);
    return sessions.some((session) => session.encounterId === encounterId);
  }
  const [draft] = await tx
    .select({ id: clinicalRecords.id })
    .from(clinicalRecords)
    .where(
      and(
        eq(clinicalRecords.encounterId, encounterId),
        eq(clinicalRecords.professionalId, professionalId),
        eq(clinicalRecords.status, "DRAFT"),
      ),
    )
    .limit(1);
  return draft !== undefined;
}

/**
 * "Abrir" on an unsigned draft of the inbox (spec 03, D6; review I7). A draft left from an earlier
 * day is outside today's assigned encounter, so the workspace's chart reads were refused. When the
 * encounter is the professional's own and still holds their unsigned record (prontuário or
 * psychology session), they hold a `CONTINUITY_OF_CARE` access for the rest of the clinic day to
 * finish and sign it, without being asked: still a grant row, audited as `CHART_ACCESS_GRANTED`
 * with `implicitBasis: OWN_UNSIGNED_DRAFT`. Like the exam result's implicit access, anything else
 * grants nothing, and the chart opens through {@link openPatientChart}: 403
 * `CHART_ACCESS_REASON_REQUIRED` (audited) without another basis. Another clinic's encounter is 404.
 */
export async function openOwnDraftForCompletion(
  scope: TenantScope,
  actor: AuthActor,
  rawEncounterId: string,
  clientMeta?: RequestClientMetadata,
  now: Date = new Date(),
): Promise<UnsignedDraftAccess> {
  const professionalId = actor.professionalId;
  if (professionalId === null || !(isDoctorWithCrm(actor) || isPsychologistWithCrp(actor))) {
    throw new AuthorizationError({
      actorId: actor.userId,
      resource: "clinical_records",
      action: "read",
      userMessagePtBr: "Apenas o profissional do atendimento retoma o seu rascunho.",
    });
  }
  const parsedId = encounterIdSchema.safeParse(rawEncounterId);
  if (!parsedId.success) {
    throw new EncounterValidationError(
      "Invalid encounter ID format",
      "Identificador de atendimento inválido.",
    );
  }
  const encounterId = parsedId.data;

  return scope.run(async (tx) => {
    const [encounter] = await tx
      .select({ patientId: encounters.patientId, professionalId: encounters.professionalId })
      .from(encounters)
      .where(eq(encounters.id, encounterId))
      .limit(1);
    if (encounter === undefined) {
      throw new EncounterNotFoundError(encounterId);
    }
    const isOwnDraft =
      encounter.professionalId === professionalId &&
      (await hasOwnUnsignedDraft(tx, actor, professionalId, encounterId));
    if (
      isOwnDraft &&
      (await resolveChartAccess(tx, actor, encounter.patientId, now)).basis === "NONE"
    ) {
      await insertChartAccessGrant(
        tx,
        actor,
        {
          professionalId,
          patientId: encounter.patientId,
          reasonCode: "CONTINUITY_OF_CARE",
          reasonNote: null,
        },
        clientMeta,
        now,
        { encounterId, implicitBasis: "OWN_UNSIGNED_DRAFT" },
      );
    }
    const chart = await openPatientChart(tx, actor, encounter.patientId);
    return { patientId: chart.patientId, basis: chart.access.basis };
  });
}
