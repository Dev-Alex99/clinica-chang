import { eq } from "drizzle-orm";
import { extractPgErrorCode } from "@/db/pg-error";
import { lockEncounter } from "@/db/row-locks";
import { psychologyRecords } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";
import { RecordAlreadyExistsError } from "@/lib/http/record-already-exists";
import { PsychologyRecordConflictError } from "./psychology-errors";

const PSYCHOLOGY_RECORD_EXISTS_MESSAGE =
  "Este registro psicológico já foi criado em outra janela ou dispositivo. Copie seu texto e recarregue a página.";

/**
 * One psychology record per encounter (ticket 03). Takes the encounter's row lock, so two first
 * saves from two tabs queue, then refuses the second with the record the first one created
 * (409 `PSYCHOLOGY_RECORD_EXISTS`). Runs in the psychologist's scope: a record of another
 * psychologist is invisible here and trips the unique key instead (`rethrowPsychologyCreateError`).
 */
export async function lockEncounterForFirstPsychologyRecord(
  tx: TenantTx,
  encounterId: string,
): Promise<void> {
  await lockEncounter(tx, encounterId);
  const [existing] = await tx
    .select({ id: psychologyRecords.id })
    .from(psychologyRecords)
    .where(eq(psychologyRecords.encounterId, encounterId))
    .limit(1);
  if (existing !== undefined) {
    throw new RecordAlreadyExistsError(
      "PSYCHOLOGY_RECORD_EXISTS",
      existing.id,
      PSYCHOLOGY_RECORD_EXISTS_MESSAGE,
    );
  }
}

/** A unique violation on create: the encounter has a record this psychologist cannot see. */
export function rethrowPsychologyCreateError(error: unknown, encounterId: string): never {
  if (extractPgErrorCode(error) === "23505") {
    throw new PsychologyRecordConflictError(
      `Psychology record already exists for encounter ${encounterId}`,
      "Já existe um registro psicológico vinculado a este atendimento.",
    );
  }
  throw error;
}
