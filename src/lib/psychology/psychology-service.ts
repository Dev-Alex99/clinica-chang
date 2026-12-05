import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import type { AppDatabase } from "@/db";
import {
  encounters,
  psychologyRecordAddendums,
  psychologyRecords,
} from "@/db/schema";
import type { PsychologyRecord, PsychologyRecordAddendum } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { recordAuditEvent, type AppTransaction } from "@/lib/audit/audit-service";
import { assertPsychologyRecordAccess, AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import {
  computeSha256Hex,
  decryptPsychologyPayload,
  encryptPsychologyPayload,
} from "./crypto";
import {
  createPsychologyAddendumSchema,
  createPsychologyRecordSchema,
  psychologyAddendumPayloadSchema,
  psychologyPatientIdParamSchema,
  psychologyRecordIdParamSchema,
  psychologySessionContentSchema,
  updatePsychologyRecordSchema,
} from "./psychology-schemas";
import type {
  CreatePsychologyAddendumInput,
  CreatePsychologyRecordInput,
  PsychologySessionContent,
  UpdatePsychologyRecordInput,
} from "./psychology-schemas";

/**
 * Typed domain error mapped to HTTP 404 Not Found.
 */
export class PsychologyRecordNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "PSYCHOLOGY_RECORD_NOT_FOUND" as const;
  public readonly recordId: string;
  public readonly userMessagePtBr = "Registro psicológico não encontrado.";

  constructor(recordId: string) {
    super(`Psychology record ${recordId} not found`);
    this.name = "PsychologyRecordNotFoundError";
    this.recordId = recordId;
  }
}

/**
 * Typed domain error mapped to HTTP 404 Not Found when the linked encounter does not exist.
 */
export class PsychologyEncounterNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "ENCOUNTER_NOT_FOUND" as const;
  public readonly encounterId: string;
  public readonly userMessagePtBr = "Atendimento não encontrado.";

  constructor(encounterId: string) {
    super(`Encounter ${encounterId} not found`);
    this.name = "PsychologyEncounterNotFoundError";
    this.encounterId = encounterId;
  }
}

/**
 * Typed domain error mapped to HTTP 409 Conflict when attempting to mutate or re-sign a SIGNED record.
 */
export class PsychologyRecordImmutableError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "CLINICAL_RECORD_IMMUTABLE" as const;
  public readonly recordId: string;
  public readonly userMessagePtBr =
    "Registro psicológico já assinado e imutável. Utilize um adendo para registrar complementações.";

  constructor(recordId: string) {
    super(`Psychology record ${recordId} is signed and immutable`);
    this.name = "PsychologyRecordImmutableError";
    this.recordId = recordId;
  }
}

/**
 * Typed domain error mapped to HTTP 409 Conflict for duplicate encounter records or invalid lifecycle state.
 */
export class PsychologyRecordConflictError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "PSYCHOLOGY_RECORD_CONFLICT" as const;
  public readonly userMessagePtBr: string;

  constructor(message: string, userMessagePtBr: string) {
    super(message);
    this.name = "PsychologyRecordConflictError";
    this.userMessagePtBr = userMessagePtBr;
  }
}

export interface PsychologyAddendumDetail {
  readonly id: string;
  readonly psychologyRecordId: string;
  readonly psychologistId: string;
  readonly content: string;
  readonly reason: string | null;
  readonly contentHash: string;
  readonly createdAt: Date;
}

export interface PsychologyRecordDetail {
  readonly id: string;
  readonly encounterId: string;
  readonly patientId: string;
  readonly psychologistId: string;
  readonly sessionNumber: number | null;
  readonly content: PsychologySessionContent;
  readonly multidisciplinarySummary: string | null;
  readonly status: PsychologyRecord["status"];
  readonly signedAt: Date | null;
  readonly contentHash: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
  readonly addendums: readonly PsychologyAddendumDetail[];
}

function resolveActorRole(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

interface PgErrorDetails {
  readonly code?: string;
  readonly constraint?: string;
}

function extractPgErrorDetails(error: unknown): PgErrorDetails {
  if (typeof error !== "object" || error === null) {
    return {};
  }

  if ("code" in error && typeof error.code === "string") {
    const constraint =
      "constraint" in error && typeof error.constraint === "string"
        ? error.constraint
        : undefined;
    return constraint !== undefined ? { code: error.code, constraint } : { code: error.code };
  }

  if ("cause" in error && typeof error.cause === "object" && error.cause !== null) {
    return extractPgErrorDetails(error.cause);
  }

  return {};
}

/**
 * Enforces strict CFP/CRP isolation using `assertPsychologyRecordAccess`.
 * When access is denied, writes a durable `ACCESS_DENIED` event to `audit_logs`
 * (without any clinical/psychological plaintext) before rethrowing `AuthorizationError` (403).
 */
async function enforcePsychologyAccess(params: {
  readonly db: AppDatabase;
  readonly actor: AuthActor;
  readonly recordOwnerProfessionalId: string | null;
  readonly attemptedAction: string;
  readonly resourceId?: string | null;
  readonly patientId?: string | null;
  readonly clientMeta?: RequestClientMetadata;
}): Promise<string> {
  try {
    assertPsychologyRecordAccess(params.actor, params.recordOwnerProfessionalId);
  } catch (error: unknown) {
    if (error instanceof AuthorizationError) {
      await recordAuditEvent(params.db, {
        actorId: params.actor.userId,
        actorRole: resolveActorRole(params.actor),
        action: "ACCESS_DENIED",
        resourceType: "psychology_record",
        resourceId: params.resourceId ?? null,
        patientId: params.patientId ?? null,
        ipAddress: params.clientMeta?.ipAddress ?? null,
        userAgent: params.clientMeta?.userAgent ?? null,
        metadata: {
          attemptedAction: params.attemptedAction,
          reason: "CFP_CRP_ISOLATION",
        },
      });
    }
    throw error;
  }

  if (params.actor.professionalId === null) {
    throw new AuthorizationError({
      actorId: params.actor.userId,
      resource: "psychology_records",
      action: "read",
      userMessagePtBr: "Acesso restrito ao psicólogo responsável com registro CRP ativo.",
    });
  }

  return params.actor.professionalId;
}

const recordOwnershipSchema = z.object({
  patient_id: z.string().uuid(),
  psychologist_id: z.string().uuid(),
  status: z.enum(["DRAFT", "SIGNED"]),
});

interface RecordOwnership {
  readonly id: string;
  readonly patientId: string;
  readonly psychologistId: string;
  readonly status: PsychologyRecord["status"];
}

/**
 * Runs `operation` in a transaction scoped to one psychologist. PostgreSQL Row-Level
 * Security hides every psychology row outside this scope from the application role.
 */
async function withPsychologistScope<T>(
  db: AppDatabase,
  psychologistId: string,
  operation: (tx: AppTransaction) => Promise<T>,
): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.psychologist_id', ${psychologistId}, true)`);
    return operation(tx);
  });
}

/** Resolves who owns a record without reading any of its content. */
async function findRecordOwnership(
  db: AppDatabase,
  recordId: string,
): Promise<RecordOwnership> {
  const result = await db.execute(
    sql`SELECT patient_id, psychologist_id, status FROM psychology_record_ownership(${recordId})`,
  );
  const [row] = result.rows;
  if (row === undefined) {
    throw new PsychologyRecordNotFoundError(recordId);
  }

  const parsed = recordOwnershipSchema.parse(row);
  return {
    id: recordId,
    patientId: parsed.patient_id,
    psychologistId: parsed.psychologist_id,
    status: parsed.status,
  };
}

function decryptRecordContent(row: PsychologyRecord): PsychologySessionContent {
  const plaintext = decryptPsychologyPayload({
    ciphertext: row.encryptedPayload,
    iv: row.encryptionIv,
    authTag: row.encryptionAuthTag,
    keyId: row.encryptionKeyId,
  });

  const parsedJson: unknown = JSON.parse(plaintext);
  return psychologySessionContentSchema.parse(parsedJson);
}

function decryptAddendumRow(row: PsychologyRecordAddendum): PsychologyAddendumDetail {
  const plaintext = decryptPsychologyPayload({
    ciphertext: row.encryptedContent,
    iv: row.encryptionIv,
    authTag: row.encryptionAuthTag,
    keyId: row.encryptionKeyId,
  });

  const parsedJson: unknown = JSON.parse(plaintext);
  const payload = psychologyAddendumPayloadSchema.parse(parsedJson);

  return {
    id: row.id,
    psychologyRecordId: row.psychologyRecordId,
    psychologistId: row.psychologistId,
    content: payload.content,
    reason: payload.reason ?? null,
    contentHash: row.contentHash.trim(),
    createdAt: row.createdAt,
  };
}

function toRecordDetail(
  row: PsychologyRecord,
  content: PsychologySessionContent,
  addendums: readonly PsychologyAddendumDetail[],
): PsychologyRecordDetail {
  return {
    id: row.id,
    encounterId: row.encounterId,
    patientId: row.patientId,
    psychologistId: row.psychologistId,
    sessionNumber: row.sessionNumber,
    content,
    multidisciplinarySummary: row.multidisciplinarySummary,
    status: row.status,
    signedAt: row.signedAt,
    contentHash: row.contentHash !== null ? row.contentHash.trim() : null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    addendums,
  };
}

function computePsychologyRecordHash(params: {
  readonly recordId: string;
  readonly encounterId: string;
  readonly patientId: string;
  readonly psychologistId: string;
  readonly sessionNumber: number | null;
  readonly content: PsychologySessionContent;
  readonly multidisciplinarySummary: string | null;
}): string {
  return computeSha256Hex(
    JSON.stringify({
      recordId: params.recordId,
      encounterId: params.encounterId,
      patientId: params.patientId,
      psychologistId: params.psychologistId,
      sessionNumber: params.sessionNumber,
      content: params.content,
      multidisciplinarySummary: params.multidisciplinarySummary,
    }),
  );
}

/**
 * Lists segregated psychology records for a patient belonging strictly to the authenticated
 * CRP-registered psychologist. Rejects all non-psychologist roles with 403 AuthorizationError.
 */
export async function listPatientPsychologyRecords(
  actor: AuthActor,
  rawPatientId: string,
  clientMeta?: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<readonly PsychologyRecordDetail[]> {
  const patientId = psychologyPatientIdParamSchema.parse(rawPatientId);

  const psychologistId = await enforcePsychologyAccess({
    db,
    actor,
    recordOwnerProfessionalId: actor.professionalId,
    attemptedAction: "PSYCHOLOGY_RECORDS_VIEWED",
    patientId,
    ...(clientMeta !== undefined ? { clientMeta } : {}),
  });

  return withPsychologistScope(db, psychologistId, async (tx) => {
    const rows = await tx
      .select()
      .from(psychologyRecords)
      .where(
        and(
          eq(psychologyRecords.patientId, patientId),
          eq(psychologyRecords.psychologistId, psychologistId),
        ),
      )
      .orderBy(desc(psychologyRecords.createdAt));

    for (const row of rows) {
      assertPsychologyRecordAccess(actor, row.psychologistId);
    }

    const recordIds = rows.map((row) => row.id);
    const addendumRows =
      recordIds.length > 0
        ? await tx
            .select()
            .from(psychologyRecordAddendums)
            .where(inArray(psychologyRecordAddendums.psychologyRecordId, recordIds))
            .orderBy(asc(psychologyRecordAddendums.createdAt))
        : [];

    const addendumsByRecordId = new Map<string, PsychologyAddendumDetail[]>();
    for (const addendumRow of addendumRows) {
      assertPsychologyRecordAccess(actor, addendumRow.psychologistId);
      const decrypted = decryptAddendumRow(addendumRow);
      const existingList = addendumsByRecordId.get(addendumRow.psychologyRecordId);
      if (existingList !== undefined) {
        existingList.push(decrypted);
      } else {
        addendumsByRecordId.set(addendumRow.psychologyRecordId, [decrypted]);
      }
    }

    const items = rows.map((row) =>
      toRecordDetail(
        row,
        decryptRecordContent(row),
        addendumsByRecordId.get(row.id) ?? [],
      ),
    );

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "PSYCHOLOGY_RECORDS_VIEWED",
      resourceType: "psychology_record",
      patientId,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        recordCount: items.length,
      },
    });

    return items;
  });
}

/**
 * Loads a single segregated psychology record by ID, enforcing strict CRP ownership
 * before decrypting any confidential session notes.
 */
export async function getPsychologyRecordById(
  actor: AuthActor,
  rawRecordId: string,
  clientMeta?: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<PsychologyRecordDetail> {
  const recordId = psychologyRecordIdParamSchema.parse(rawRecordId);

  // Deny non-CRP / non-psychologist actors immediately without leaking record existence.
  const psychologistId = await enforcePsychologyAccess({
    db,
    actor,
    recordOwnerProfessionalId: actor.professionalId,
    attemptedAction: "PSYCHOLOGY_RECORD_VIEWED",
    resourceId: recordId,
    ...(clientMeta !== undefined ? { clientMeta } : {}),
  });

  const ownership = await findRecordOwnership(db, recordId);

  // Enforce strict ownership against the persisted psychologistId (rejects different psychologists).
  await enforcePsychologyAccess({
    db,
    actor,
    recordOwnerProfessionalId: ownership.psychologistId,
    attemptedAction: "PSYCHOLOGY_RECORD_VIEWED",
    resourceId: ownership.id,
    patientId: ownership.patientId,
    ...(clientMeta !== undefined ? { clientMeta } : {}),
  });

  return withPsychologistScope(db, psychologistId, async (tx) => {
    const [row] = await tx
      .select()
      .from(psychologyRecords)
      .where(eq(psychologyRecords.id, recordId))
      .limit(1);

    if (row === undefined) {
      throw new PsychologyRecordNotFoundError(recordId);
    }

    const addendumRows = await tx
      .select()
      .from(psychologyRecordAddendums)
      .where(eq(psychologyRecordAddendums.psychologyRecordId, row.id))
      .orderBy(asc(psychologyRecordAddendums.createdAt));

    const addendums = addendumRows.map((addendumRow) => decryptAddendumRow(addendumRow));
    const detail = toRecordDetail(row, decryptRecordContent(row), addendums);

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "PSYCHOLOGY_RECORD_VIEWED",
      resourceType: "psychology_record",
      resourceId: row.id,
      patientId: row.patientId,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        status: row.status,
        addendumCount: addendums.length,
      },
    });

    return detail;
  });
}

/**
 * Creates a new DRAFT segregated psychology record with AES-256-GCM encrypted session content
 * and an atomic fail-closed audit log entry.
 */
export async function createPsychologyRecord(
  actor: AuthActor,
  rawPatientId: string,
  rawInput: CreatePsychologyRecordInput,
  clientMeta?: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<PsychologyRecordDetail> {
  const patientId = psychologyPatientIdParamSchema.parse(rawPatientId);

  const psychologistId = await enforcePsychologyAccess({
    db,
    actor,
    recordOwnerProfessionalId: actor.professionalId,
    attemptedAction: "PSYCHOLOGY_RECORD_CREATED",
    patientId,
    ...(clientMeta !== undefined ? { clientMeta } : {}),
  });

  const parsed = createPsychologyRecordSchema.parse(rawInput);

  const [encounter] = await db
    .select({
      id: encounters.id,
      patientId: encounters.patientId,
      professionalId: encounters.professionalId,
    })
    .from(encounters)
    .where(eq(encounters.id, parsed.encounterId))
    .limit(1);

  if (encounter === undefined) {
    throw new PsychologyEncounterNotFoundError(parsed.encounterId);
  }

  if (encounter.patientId !== patientId) {
    throw new PsychologyRecordConflictError(
      `Encounter ${parsed.encounterId} does not belong to patient ${patientId}`,
      "O atendimento informado não pertence a este paciente.",
    );
  }

  // Ensure the encounter is owned by the acting psychologist.
  await enforcePsychologyAccess({
    db,
    actor,
    recordOwnerProfessionalId: encounter.professionalId,
    attemptedAction: "PSYCHOLOGY_RECORD_CREATED",
    patientId,
    ...(clientMeta !== undefined ? { clientMeta } : {}),
  });

  const resolvedSessionNumber =
    parsed.sessionNumber ?? parsed.content.sessionNumber ?? null;

  const normalizedContent: PsychologySessionContent = {
    ...parsed.content,
    sessionNumber: resolvedSessionNumber,
  };

  const encrypted = encryptPsychologyPayload(JSON.stringify(normalizedContent));
  const recordId = generateUuidV7();

  try {
    return await withPsychologistScope(db, psychologistId, async (tx) => {
      const [created] = await tx
        .insert(psychologyRecords)
        .values({
          id: recordId,
          encounterId: parsed.encounterId,
          patientId,
          psychologistId,
          sessionNumber: resolvedSessionNumber,
          encryptedPayload: encrypted.ciphertext,
          encryptionIv: encrypted.iv,
          encryptionAuthTag: encrypted.authTag,
          encryptionKeyId: encrypted.keyId,
          multidisciplinarySummary: parsed.multidisciplinarySummary ?? null,
          status: "DRAFT",
          signedAt: null,
          contentHash: null,
        })
        .returning();

      if (created === undefined) {
        throw new Error("Psychology record insert returned no row");
      }

      await recordAuditEvent(tx, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "PSYCHOLOGY_RECORD_CREATED",
        resourceType: "psychology_record",
        resourceId: created.id,
        patientId: created.patientId,
        ipAddress: clientMeta?.ipAddress ?? null,
        userAgent: clientMeta?.userAgent ?? null,
        metadata: {
          encounterId: created.encounterId,
          status: created.status,
          hasMultidisciplinarySummary: created.multidisciplinarySummary !== null,
          encryptionKeyId: created.encryptionKeyId,
        },
      });

      return toRecordDetail(created, normalizedContent, []);
    });
  } catch (error: unknown) {
    const pgDetails = extractPgErrorDetails(error);
    if (pgDetails.code === "23505") {
      throw new PsychologyRecordConflictError(
        `Psychology record already exists for encounter ${parsed.encounterId}`,
        "Já existe um registro psicológico vinculado a este atendimento.",
      );
    }
    throw error;
  }
}

/**
 * Updates a DRAFT psychology record owned by the acting CRP psychologist.
 * Explicitly blocks mutation of SIGNED records with 409 Conflict (CLINICAL_RECORD_IMMUTABLE).
 */
export async function updatePsychologyRecord(
  actor: AuthActor,
  rawRecordId: string,
  rawInput: UpdatePsychologyRecordInput,
  clientMeta?: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<PsychologyRecordDetail> {
  const recordId = psychologyRecordIdParamSchema.parse(rawRecordId);

  const psychologistId = await enforcePsychologyAccess({
    db,
    actor,
    recordOwnerProfessionalId: actor.professionalId,
    attemptedAction: "PSYCHOLOGY_RECORD_UPDATED",
    resourceId: recordId,
    ...(clientMeta !== undefined ? { clientMeta } : {}),
  });

  const parsed = updatePsychologyRecordSchema.parse(rawInput);

  const precheck = await findRecordOwnership(db, recordId);

  await enforcePsychologyAccess({
    db,
    actor,
    recordOwnerProfessionalId: precheck.psychologistId,
    attemptedAction: "PSYCHOLOGY_RECORD_UPDATED",
    resourceId: precheck.id,
    patientId: precheck.patientId,
    ...(clientMeta !== undefined ? { clientMeta } : {}),
  });

  return withPsychologistScope(db, psychologistId, async (tx) => {
    const [existing] = await tx
      .select()
      .from(psychologyRecords)
      .where(eq(psychologyRecords.id, recordId))
      .for("update")
      .limit(1);

    if (existing === undefined) {
      throw new PsychologyRecordNotFoundError(recordId);
    }

    assertPsychologyRecordAccess(actor, existing.psychologistId);

    if (existing.status === "SIGNED") {
      throw new PsychologyRecordImmutableError(existing.id);
    }

    if (
      parsed.expectedUpdatedAt !== undefined &&
      Date.parse(parsed.expectedUpdatedAt) !== existing.updatedAt.getTime() &&
      (parsed.editorId === undefined || parsed.editorId !== existing.lastEditorId)
    ) {
      throw new PsychologyRecordConflictError(
        `Psychology record ${existing.id} changed since it was loaded`,
        "Este registro foi alterado em outra janela ou dispositivo. Copie seu texto e recarregue a página.",
      );
    }

    const currentContent = decryptRecordContent(existing);
    const nextSessionNumber =
      parsed.sessionNumber !== undefined
        ? parsed.sessionNumber
        : parsed.content?.sessionNumber !== undefined
          ? parsed.content.sessionNumber
          : existing.sessionNumber;

    const nextContent: PsychologySessionContent =
      parsed.content !== undefined
        ? {
            ...parsed.content,
            sessionNumber: nextSessionNumber,
          }
        : {
            ...currentContent,
            sessionNumber: nextSessionNumber,
          };

    const updatedFields: string[] = [];
    const updateValues: Partial<typeof psychologyRecords.$inferInsert> = {
      updatedAt: new Date(),
      lastEditorId: parsed.editorId ?? null,
    };

    if (parsed.sessionNumber !== undefined || parsed.content !== undefined) {
      const reencrypted = encryptPsychologyPayload(JSON.stringify(nextContent));
      updateValues.sessionNumber = nextSessionNumber;
      updateValues.encryptedPayload = reencrypted.ciphertext;
      updateValues.encryptionIv = reencrypted.iv;
      updateValues.encryptionAuthTag = reencrypted.authTag;
      updateValues.encryptionKeyId = reencrypted.keyId;
      if (parsed.sessionNumber !== undefined) {
        updatedFields.push("sessionNumber");
      }
      if (parsed.content !== undefined) {
        updatedFields.push("content");
      }
    }

    if (parsed.multidisciplinarySummary !== undefined) {
      updateValues.multidisciplinarySummary = parsed.multidisciplinarySummary;
      updatedFields.push("multidisciplinarySummary");
    }

    const [updated] = await tx
      .update(psychologyRecords)
      .set(updateValues)
      .where(eq(psychologyRecords.id, existing.id))
      .returning();

    if (updated === undefined) {
      throw new PsychologyRecordNotFoundError(existing.id);
    }

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "PSYCHOLOGY_RECORD_UPDATED",
      resourceType: "psychology_record",
      resourceId: updated.id,
      patientId: updated.patientId,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        updatedFields,
      },
    });

    return toRecordDetail(updated, nextContent, []);
  });
}

/**
 * Seals and signs a DRAFT psychology record with a SHA-256 `contentHash` and `signedAt` timestamp.
 * Once SIGNED, the record becomes permanently immutable (enforced by service + PostgreSQL trigger).
 */
export async function signPsychologyRecord(
  actor: AuthActor,
  rawRecordId: string,
  clientMeta?: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<PsychologyRecordDetail> {
  const recordId = psychologyRecordIdParamSchema.parse(rawRecordId);

  const psychologistId = await enforcePsychologyAccess({
    db,
    actor,
    recordOwnerProfessionalId: actor.professionalId,
    attemptedAction: "PSYCHOLOGY_RECORD_SIGNED",
    resourceId: recordId,
    ...(clientMeta !== undefined ? { clientMeta } : {}),
  });

  const precheck = await findRecordOwnership(db, recordId);

  await enforcePsychologyAccess({
    db,
    actor,
    recordOwnerProfessionalId: precheck.psychologistId,
    attemptedAction: "PSYCHOLOGY_RECORD_SIGNED",
    resourceId: precheck.id,
    patientId: precheck.patientId,
    ...(clientMeta !== undefined ? { clientMeta } : {}),
  });

  return withPsychologistScope(db, psychologistId, async (tx) => {
    const [existing] = await tx
      .select()
      .from(psychologyRecords)
      .where(eq(psychologyRecords.id, recordId))
      .for("update")
      .limit(1);

    if (existing === undefined) {
      throw new PsychologyRecordNotFoundError(recordId);
    }

    assertPsychologyRecordAccess(actor, existing.psychologistId);

    if (existing.status === "SIGNED") {
      throw new PsychologyRecordImmutableError(existing.id);
    }

    const decryptedContent = decryptRecordContent(existing);
    const contentHash = computePsychologyRecordHash({
      recordId: existing.id,
      encounterId: existing.encounterId,
      patientId: existing.patientId,
      psychologistId: existing.psychologistId,
      sessionNumber: existing.sessionNumber,
      content: decryptedContent,
      multidisciplinarySummary: existing.multidisciplinarySummary,
    });
    const signedAt = new Date();

    const [signed] = await tx
      .update(psychologyRecords)
      .set({
        status: "SIGNED",
        signedAt,
        contentHash,
        updatedAt: signedAt,
      })
      .where(eq(psychologyRecords.id, existing.id))
      .returning();

    if (signed === undefined) {
      throw new PsychologyRecordNotFoundError(existing.id);
    }

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "PSYCHOLOGY_RECORD_SIGNED",
      resourceType: "psychology_record",
      resourceId: signed.id,
      patientId: signed.patientId,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        status: signed.status,
        contentHash,
      },
    });

    return toRecordDetail(signed, decryptedContent, []);
  });
}

/**
 * Appends an encrypted, immutable addendum row to a SIGNED psychology record.
 * Enforces strict CRP ownership and writes an atomic fail-closed audit log entry.
 */
export async function addPsychologyAddendum(
  actor: AuthActor,
  rawRecordId: string,
  rawInput: CreatePsychologyAddendumInput,
  clientMeta?: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<PsychologyAddendumDetail> {
  const recordId = psychologyRecordIdParamSchema.parse(rawRecordId);

  const psychologistId = await enforcePsychologyAccess({
    db,
    actor,
    recordOwnerProfessionalId: actor.professionalId,
    attemptedAction: "PSYCHOLOGY_ADDENDUM_CREATED",
    resourceId: recordId,
    ...(clientMeta !== undefined ? { clientMeta } : {}),
  });

  const parsed = createPsychologyAddendumSchema.parse(rawInput);

  const precheck = await findRecordOwnership(db, recordId);

  await enforcePsychologyAccess({
    db,
    actor,
    recordOwnerProfessionalId: precheck.psychologistId,
    attemptedAction: "PSYCHOLOGY_ADDENDUM_CREATED",
    resourceId: precheck.id,
    patientId: precheck.patientId,
    ...(clientMeta !== undefined ? { clientMeta } : {}),
  });

  if (precheck.status !== "SIGNED") {
    throw new PsychologyRecordConflictError(
      `Cannot append addendum to DRAFT psychology record ${precheck.id}`,
      "Adendos só podem ser adicionados a registros psicológicos já assinados.",
    );
  }

  const addendumPayload = psychologyAddendumPayloadSchema.parse({
    schemaVersion: 1,
    content: parsed.content,
    reason: parsed.reason ?? null,
  });

  const serializedPayload = JSON.stringify(addendumPayload);
  const encrypted = encryptPsychologyPayload(serializedPayload);
  const contentHash = computeSha256Hex(
    JSON.stringify({
      psychologyRecordId: precheck.id,
      psychologistId,
      payload: addendumPayload,
    }),
  );
  const addendumId = generateUuidV7();

  return withPsychologistScope(db, psychologistId, async (tx) => {
    const [created] = await tx
      .insert(psychologyRecordAddendums)
      .values({
        id: addendumId,
        psychologyRecordId: precheck.id,
        psychologistId,
        encryptedContent: encrypted.ciphertext,
        encryptionIv: encrypted.iv,
        encryptionAuthTag: encrypted.authTag,
        encryptionKeyId: encrypted.keyId,
        contentHash,
      })
      .returning();

    if (created === undefined) {
      throw new Error("Psychology addendum insert returned no row");
    }

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "PSYCHOLOGY_ADDENDUM_CREATED",
      resourceType: "psychology_record_addendum",
      resourceId: created.id,
      patientId: precheck.patientId,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        psychologyRecordId: precheck.id,
        contentHash,
        encryptionKeyId: created.encryptionKeyId,
      },
    });

    return {
      id: created.id,
      psychologyRecordId: created.psychologyRecordId,
      psychologistId: created.psychologistId,
      content: addendumPayload.content,
      reason: addendumPayload.reason ?? null,
      contentHash: created.contentHash.trim(),
      createdAt: created.createdAt,
    };
  });
}
