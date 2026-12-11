import { eq } from "drizzle-orm";
import { clinicalRecords, encounters } from "@/db/schema";
import type { TenantScope } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import type { SpecialtyPayloadInput } from "@/lib/clinical/clinical-schemas";
import { schemaVersionKeyFor } from "@/lib/clinical/specialty-form-key";
import { specialtyPayloadSchema } from "@/lib/clinical/clinical-schemas";

/**
 * A `DRAFT` prontuário of `encounterId` stored in an older payload version, as one saved before a
 * newer form version shipped. The write path creates every new record in the current version
 * (spec 04, D5; review I12), so suites that read, edit or sign an old version insert it directly.
 */
export async function insertLegacyClinicalDraft(
  scope: TenantScope,
  encounterId: string,
  payload: SpecialtyPayloadInput,
  soap: { readonly subjective?: string } = {},
): Promise<string> {
  const parsed = specialtyPayloadSchema.parse(payload);
  return scope.run(async (tx) => {
    const [encounter] = await tx
      .select({
        patientId: encounters.patientId,
        professionalId: encounters.professionalId,
        specialtyId: encounters.specialtyId,
      })
      .from(encounters)
      .where(eq(encounters.id, encounterId))
      .limit(1);
    if (encounter === undefined) {
      throw new Error(`Encounter ${encounterId} not found for the legacy draft fixture`);
    }
    const id = generateUuidV7();
    await tx.insert(clinicalRecords).values({
      id,
      encounterId,
      ...encounter,
      subjective: soap.subjective ?? null,
      schemaVersion: schemaVersionKeyFor(parsed),
      specialtyPayload: { ...parsed },
    });
    return id;
  });
}
