import { createHash, randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import type { AppDatabase } from "@/db";
import { consentTerms, professionals, users } from "@/db/schema";
import type { ConsentSignerRole } from "@/db/schema/enums";
import { generateUuidV7 } from "@/db/uuid";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import type { AppTransaction } from "@/lib/audit/audit-service";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { resolveActorRole } from "./consent-access";
import { ConsentTermNotFoundError } from "./consent-errors";
import { formatCouncilRegistration } from "./consent-pdf";
import type { ConsentTermListStatus } from "./consent-term-status";

const CONSENT_TOKEN_BYTES = 32;
const CONSENT_EXPIRY_MS = 24 * 60 * 60 * 1000; // 24 hours

export interface ConsentTermSummary {
  readonly id: string;
  readonly patientId: string;
  readonly encounterId: string | null;
  readonly professionalId: string;
  readonly professionalName: string;
  readonly councilLabel: string;
  readonly templateKey: string;
  readonly title: string;
  readonly status: ConsentTermListStatus;
  readonly signerName: string | null;
  readonly signerRole: ConsentSignerRole | null;
  readonly signerCpf: string | null;
  readonly signerIdentityVerified: boolean | null;
  readonly contentHash: string | null;
  readonly expiresAt: Date;
  readonly signedAt: Date | null;
  readonly createdAt: Date;
}

export interface CreatedConsentTermResult {
  readonly consent: ConsentTermSummary;
  readonly token: string;
  readonly path: string;
}

/** Content of a new pending term; the caller has already checked access and the references. */
export interface PendingConsentTermContent {
  readonly patientId: string;
  readonly encounterId: string | null;
  readonly professionalId: string;
  readonly templateKey: string;
  readonly title: string;
  readonly bodyText: string;
}

/** Audit event written in the same transaction as the insert. */
export type ConsentIssuanceAudit =
  | { readonly action: "CONSENT_TERM_CREATED" }
  | { readonly action: "CONSENT_TERM_REISSUED"; readonly previousConsentId: string };

export function hashConsentToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function generateRawConsentToken(): string {
  return randomBytes(CONSENT_TOKEN_BYTES).toString("base64url");
}

/**
 * Inserts a `PENDING` TCLE with a single-use 256-bit base64url token (persisting only its
 * SHA-256 hash) and a 24h expiry, and records the given audit action in the same transaction
 * so the term never exists without its audit trail. `beforeInsert` runs first in that
 * transaction, for checks that must hold when the term is inserted (locks, uniqueness).
 */
export async function issuePendingConsentTerm(
  db: AppDatabase,
  actor: AuthActor,
  content: PendingConsentTermContent,
  audit: ConsentIssuanceAudit,
  clientMeta: RequestClientMetadata,
  beforeInsert?: (tx: AppTransaction) => Promise<void>,
): Promise<CreatedConsentTermResult> {
  const [profRow] = await db
    .select({
      fullName: users.fullName,
      councilType: professionals.councilType,
      councilNumber: professionals.councilNumber,
      councilUf: professionals.councilUf,
    })
    .from(professionals)
    .innerJoin(users, eq(professionals.userId, users.id))
    .where(eq(professionals.id, content.professionalId))
    .limit(1);

  if (profRow === undefined) {
    throw new ConsentTermNotFoundError("Profissional responsável não encontrado.");
  }

  const token = generateRawConsentToken();

  const created = await db.transaction(async (tx) => {
    await beforeInsert?.(tx);
    const [inserted] = await tx
      .insert(consentTerms)
      .values({
        id: generateUuidV7(),
        patientId: content.patientId,
        encounterId: content.encounterId,
        professionalId: content.professionalId,
        templateKey: content.templateKey,
        title: content.title,
        bodyText: content.bodyText,
        tokenHash: hashConsentToken(token),
        status: "PENDING",
        expiresAt: new Date(Date.now() + CONSENT_EXPIRY_MS),
      })
      .returning();

    if (inserted === undefined) {
      throw new Error("Consent term insert returned no row");
    }

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: audit.action,
      resourceType: "consent_term",
      resourceId: inserted.id,
      patientId: inserted.patientId,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: {
        templateKey: inserted.templateKey,
        hasEncounter: inserted.encounterId !== null,
        ...(audit.action === "CONSENT_TERM_REISSUED"
          ? { previousConsentId: audit.previousConsentId }
          : {}),
      },
    });

    return inserted;
  });

  return {
    consent: {
      id: created.id,
      patientId: created.patientId,
      encounterId: created.encounterId,
      professionalId: created.professionalId,
      professionalName: profRow.fullName,
      councilLabel: formatCouncilRegistration(
        profRow.councilType,
        profRow.councilNumber,
        profRow.councilUf,
      ),
      templateKey: created.templateKey,
      title: created.title,
      status: created.status,
      signerName: created.signerName,
      signerRole: created.signerRole,
      signerCpf: created.signerCpf,
      signerIdentityVerified: created.signerIdentityVerified,
      contentHash: created.contentHash,
      expiresAt: created.expiresAt,
      signedAt: created.signedAt,
      createdAt: created.createdAt,
    },
    token,
    path: `/termo/${token}`,
  };
}
