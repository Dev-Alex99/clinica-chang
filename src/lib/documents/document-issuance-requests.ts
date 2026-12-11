import { createHash } from "node:crypto";
import { eq, and, inArray, sql } from "drizzle-orm";
import { clinicalDocuments, documentIssuanceRequests } from "@/db/schema";
import type { ClinicalDocument } from "@/db/schema";
import type { TenantTx } from "@/db/tenant-scope";

/** The same idempotency key sent with another request body, or by another user (409). */
export class IssuanceRequestConflictError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "IDEMPOTENCY_KEY_REUSED" as const;
  public readonly userMessagePtBr =
    "Esta emissão já foi processada com outro conteúdo. Recarregue a página e confira as receitas emitidas.";

  constructor() {
    super("Idempotency key reused with a different request");
    this.name = "IssuanceRequestConflictError";
  }
}

/**
 * Serializes every request carrying `idempotencyKey` in this clinic until the transaction ends.
 * It is the first lock an issuing transaction takes, before any row lock (see `row-locks.ts`).
 */
export async function lockIssuanceRequest(tx: TenantTx, idempotencyKey: string): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`document-issuance:${tx.__tenant}:${idempotencyKey}`}, 0))`,
  );
}

/** SHA-256 of the request as parsed, idempotency key excluded. */
export function issuanceRequestHash(request: Readonly<Record<string, unknown>>): string {
  const { idempotencyKey: _key, ...body } = request;
  return createHash("sha256").update(JSON.stringify(body)).digest("hex");
}

export interface IssuanceRequestIdentity {
  readonly idempotencyKey: string;
  readonly requestedByUserId: string;
  readonly encounterId: string;
  readonly requestSha256: string;
}

/**
 * Inside the issuing transaction, under {@link lockIssuanceRequest}: the documents an earlier
 * request with this key issued, in print order, or `null` when the key is new. A key reused with
 * another body, encounter or user is refused rather than replayed.
 */
async function findIssuedRequest(
  tx: TenantTx,
  request: IssuanceRequestIdentity,
): Promise<readonly ClinicalDocument[] | null> {
  const [existing] = await tx
    .select()
    .from(documentIssuanceRequests)
    .where(eq(documentIssuanceRequests.idempotencyKey, request.idempotencyKey))
    .limit(1);
  if (existing === undefined) {
    return null;
  }
  if (
    existing.requestSha256 !== request.requestSha256 ||
    existing.requestedByUserId !== request.requestedByUserId ||
    existing.encounterId !== request.encounterId
  ) {
    throw new IssuanceRequestConflictError();
  }
  if (existing.documentIds.length === 0) {
    return [];
  }
  const rows = await tx
    .select()
    .from(clinicalDocuments)
    .where(
      and(
        eq(clinicalDocuments.encounterId, existing.encounterId),
        inArray(clinicalDocuments.id, existing.documentIds),
      ),
    );
  const byId = new Map(rows.map((row) => [row.id, row]));
  return existing.documentIds.flatMap((id) => byId.get(id) ?? []);
}

/** Records the accepted request with the documents it issued, in print order. */
async function recordIssuedRequest(
  tx: TenantTx,
  request: IssuanceRequestIdentity,
  documentIds: readonly string[],
): Promise<void> {
  await tx.insert(documentIssuanceRequests).values({
    idempotencyKey: request.idempotencyKey,
    requestedByUserId: request.requestedByUserId,
    encounterId: request.encounterId,
    requestSha256: request.requestSha256,
    documentIds: [...documentIds],
  });
}

/**
 * Runs `issue` once per idempotency key, inside the issuing transaction: the key's lock first, then
 * either the documents an earlier request with this key issued, or `issue()` and the record of
 * what it issued. A request that fails (a refusal, a safety alert) records nothing, so its retry
 * with the same key issues normally.
 */
export async function issueOnce(
  tx: TenantTx,
  request: IssuanceRequestIdentity,
  issue: () => Promise<readonly ClinicalDocument[]>,
): Promise<readonly ClinicalDocument[]> {
  await lockIssuanceRequest(tx, request.idempotencyKey);
  const alreadyIssued = await findIssuedRequest(tx, request);
  if (alreadyIssued !== null) {
    return alreadyIssued;
  }
  const created = await issue();
  await recordIssuedRequest(
    tx,
    request,
    created.map((document) => document.id),
  );
  return created;
}
