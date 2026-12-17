import { eq } from "drizzle-orm";
import { clinicalRecords } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";
import { RecordAlreadyExistsError } from "@/lib/http/record-already-exists";

const CLINICAL_RECORD_EXISTS_MESSAGE =
  "Este prontuário já foi criado em outra janela ou dispositivo. Copie seu texto e recarregue a página.";

/**
 * One clinical record per encounter. Call it with the encounter's row lock held, so two first
 * saves queue and the second learns the record the first created (409 `CLINICAL_RECORD_EXISTS`).
 */
export async function assertNoClinicalRecordFor(tx: TenantTx, encounterId: string): Promise<void> {
  const [existing] = await tx
    .select({ id: clinicalRecords.id })
    .from(clinicalRecords)
    .where(eq(clinicalRecords.encounterId, encounterId))
    .limit(1);
  if (existing !== undefined) {
    throw new RecordAlreadyExistsError(
      "CLINICAL_RECORD_EXISTS",
      existing.id,
      CLINICAL_RECORD_EXISTS_MESSAGE,
    );
  }
}
