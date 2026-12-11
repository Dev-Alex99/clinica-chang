import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import { patientAllergies } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";
import type { PatientChart } from "@/lib/clinical/chart-access";

/**
 * Plano de Ação de Anafilaxia (spec 04, D7; ticket 13): what the issuing server adds to the
 * request. The allergens are never taken from the client: they are the patient's CONFIRMED and
 * ACTIVE allergies as stored when the plan is issued, frozen into the document's payload. The
 * rescue medication is the doctor's own text; the auto-injector itself is still prescribed on a
 * prescription, which the plan only mentions.
 */

export const anaphylaxisPlanAllergenSchema = z.object({
  substance: z.string().trim().min(1).max(200),
  reaction: z.string().trim().min(1).max(500).optional(),
});

/** As stored in `clinical_documents.payload.anaphylaxisPlan`. */
export const persistedAnaphylaxisPlanSchema = z.object({
  allergens: z.array(anaphylaxisPlanAllergenSchema).min(1).max(100),
  rescueMedication: z.string().trim().min(1).max(2000),
});

export type PersistedAnaphylaxisPlan = z.infer<typeof persistedAnaphylaxisPlanSchema>;

/** The doctor's rescue medication text, as the request carries it. */
export const rescueMedicationSchema = z.string().trim().min(1).max(2000);

export const RESCUE_MEDICATION_REQUIRED_MESSAGE =
  "Informe a medicação de resgate do Plano de Ação de Anafilaxia.";

export class AnaphylaxisPlanWithoutConfirmedAllergiesError extends Error {
  public readonly statusCode = 422 as const;
  public readonly code = "ANAPHYLAXIS_PLAN_WITHOUT_CONFIRMED_ALLERGIES" as const;
  public readonly userMessagePtBr =
    "O paciente não tem alergias confirmadas e ativas. Confirme a alergia na lista de alergias antes de emitir o Plano de Ação de Anafilaxia.";

  constructor() {
    super("Anaphylaxis action plan requires at least one confirmed active allergy");
    this.name = "AnaphylaxisPlanWithoutConfirmedAllergiesError";
  }
}

/**
 * The plan of the chart's patient: its confirmed active allergies, read `FOR SHARE` so an allergy
 * being changed (for example downgraded to suspected) is waited for and then read as committed.
 * Throws {@link AnaphylaxisPlanWithoutConfirmedAllergiesError} (422) when there is none.
 */
export async function buildAnaphylaxisPlan(
  tx: TenantTx,
  chart: PatientChart,
  rescueMedication: string | undefined,
): Promise<PersistedAnaphylaxisPlan> {
  const rows = await tx
    .select({ substance: patientAllergies.substance, reaction: patientAllergies.reaction })
    .from(patientAllergies)
    .where(
      and(
        eq(patientAllergies.patientId, chart.patientId),
        eq(patientAllergies.status, "ACTIVE"),
        eq(patientAllergies.verification, "CONFIRMED"),
      ),
    )
    .orderBy(asc(patientAllergies.substance), asc(patientAllergies.id))
    .for("share");
  if (rows.length === 0) {
    throw new AnaphylaxisPlanWithoutConfirmedAllergiesError();
  }
  return persistedAnaphylaxisPlanSchema.parse({
    allergens: rows.map((row) => {
      const reaction = row.reaction?.trim() ?? "";
      return reaction.length > 0
        ? { substance: row.substance, reaction }
        : { substance: row.substance };
    }),
    rescueMedication,
  });
}
