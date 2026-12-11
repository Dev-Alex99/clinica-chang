import { inArray } from "drizzle-orm";
import {
  MEDICAL_FORM_KEYS,
  MEDICAL_PAYLOAD_SCHEMA_KEYS,
  PSYCHOLOGY_PAYLOAD_SCHEMA_KEY,
} from "../lib/clinical/specialty-form-key";
import type { AppDatabase, AppTransaction } from "./index";
import type { RecordDomain } from "./schema/enums";
import { payloadSchemas } from "./schema";

export interface PayloadSchemaSeed {
  readonly key: string;
  readonly recordDomain: RecordDomain;
}

/** Every clinical form key the repository ships: the medical forms, and the isolated psychology record. */
export const SHIPPED_PAYLOAD_SCHEMAS: readonly PayloadSchemaSeed[] = [
  ...MEDICAL_FORM_KEYS.map((formKey) => ({
    key: MEDICAL_PAYLOAD_SCHEMA_KEYS[formKey],
    recordDomain: "MEDICAL" as const,
  })),
  { key: PSYCHOLOGY_PAYLOAD_SCHEMA_KEY, recordDomain: "PSYCHOLOGY" },
];

/** A shipped key already stored under another record domain: specialties may point at it. */
export class PayloadSchemaDomainChangeError extends Error {
  constructor(keys: readonly string[]) {
    super(
      `Payload schema keys cannot change their record domain: ${keys.join(", ")}. Ship a new key instead.`,
    );
    this.name = "PayloadSchemaDomainChangeError";
  }
}

/**
 * Inserts the shipped form keys into the global `payload_schemas` table, which
 * `specialties (payload_schema_key, record_domain)` references. The deploy bootstrap runs it before
 * the application opens, so adding a form is a TS change and no migration. Never deletes a key nor
 * changes its record domain ({@link PayloadSchemaDomainChangeError}): that would let a medical
 * specialty open the psychology record. Idempotent; a run over an up-to-date table writes no row.
 * Returns how many keys it shipped.
 */
export async function syncPayloadSchemas(
  db: AppDatabase | AppTransaction,
  seeds: readonly PayloadSchemaSeed[] = SHIPPED_PAYLOAD_SCHEMAS,
): Promise<number> {
  if (seeds.length === 0) {
    return 0;
  }
  await db.transaction(async (tx) => {
    await tx
      .insert(payloadSchemas)
      .values(seeds.map((seed) => ({ key: seed.key, recordDomain: seed.recordDomain })))
      .onConflictDoNothing({ target: payloadSchemas.key });
    const stored = await tx
      .select()
      .from(payloadSchemas)
      .where(
        inArray(
          payloadSchemas.key,
          seeds.map((seed) => seed.key),
        ),
      );
    const domainByKey = new Map(stored.map((row) => [row.key, row.recordDomain]));
    const moved = seeds
      .filter((seed) => domainByKey.get(seed.key) !== seed.recordDomain)
      .map((seed) => seed.key);
    if (moved.length > 0) {
      throw new PayloadSchemaDomainChangeError(moved);
    }
  });
  return seeds.length;
}
