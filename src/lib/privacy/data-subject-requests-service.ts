import { and, asc, desc, eq, ilike, inArray, lt, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { lockPatient } from "@/db/row-locks";
import { dataSubjectRequests, patients, users } from "@/db/schema";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { assertAuthorized, AuthorizationError, canAccessResource } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import {
  isClosedDataSubjectRequestStatus,
  isValidDataSubjectRequestTransition,
  LGPD_ART_19_DEADLINE_DAYS,
} from "./data-subject-request-kinds";
import type { DataSubjectRequestStatus, DataSubjectRightType } from "./data-subject-request-kinds";
import {
  computeDeadlineFields,
  createDataSubjectRequestSchema,
  DataSubjectRequestConflictError,
  dataSubjectRequestIdParamSchema,
  DataSubjectRequestNotFoundError,
  listDataSubjectRequestsQuerySchema,
  MS_PER_DAY,
  updateDataSubjectRequestSchema,
} from "./data-subject-requests-schemas";
import type {
  CreateDataSubjectRequestInput,
  DataSubjectRequestConflictCode,
  DataSubjectRequestItem,
  ListDataSubjectRequestsQuery,
  ListDataSubjectRequestsResult,
  UpdateDataSubjectRequestInput,
} from "./data-subject-requests-schemas";

export {
  AuthorizationError,
  createDataSubjectRequestSchema,
  DataSubjectRequestConflictError,
  dataSubjectRequestIdParamSchema,
  DataSubjectRequestNotFoundError,
  listDataSubjectRequestsQuerySchema,
  updateDataSubjectRequestSchema,
};
export type {
  CreateDataSubjectRequestInput,
  DataSubjectRequestConflictCode,
  DataSubjectRequestItem,
  ListDataSubjectRequestsQuery,
  ListDataSubjectRequestsResult,
  UpdateDataSubjectRequestInput,
};

function resolveActorRole(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

async function assertAdminPrivacyAccess(
  scope: TenantScope,
  actor: AuthActor,
  action: "create" | "read" | "update",
  clientMeta?: RequestClientMetadata,
  resourceId: string | null = null,
): Promise<void> {
  if (canAccessResource(actor, "privacy_requests", action)) {
    return;
  }
  await scope.run((tx) =>
    recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "ACCESS_DENIED",
      resourceType: "data_subject_request",
      resourceId,
      patientId: null,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: { requiredResource: "privacy_requests", requiredAction: action },
    }),
  );
  assertAuthorized(actor, "privacy_requests", action);
}

interface RawJoinedRow {
  readonly id: string;
  readonly patientId: string;
  readonly patientFullName: string;
  readonly patientSocialName: string | null;
  readonly patientCpf: string | null;
  readonly rightType: DataSubjectRightType;
  readonly status: DataSubjectRequestStatus;
  readonly requestedAt: Date;
  readonly dueAt: Date;
  readonly identityVerifiedAt: Date | null;
  readonly identityVerificationMethod: string | null;
  readonly requestNotes: string | null;
  readonly responseSummary: string | null;
  readonly respondedAt: Date | null;
  readonly createdByUserId: string;
  readonly createdByName: string;
  readonly handledByUserId: string | null;
  readonly handledByName: string | null;
  readonly updatedAt: Date;
}

function toDto(row: RawJoinedRow, now: Date): DataSubjectRequestItem {
  return { ...row, ...computeDeadlineFields(row.status, row.dueAt, now) };
}

async function selectRequestItem(
  tx: TenantTx,
  requestId: string,
  now: Date,
): Promise<DataSubjectRequestItem | null> {
  const creator = alias(users, "dsr_creator");
  const handler = alias(users, "dsr_handler");
  const [row] = await tx
    .select({
      id: dataSubjectRequests.id,
      patientId: dataSubjectRequests.patientId,
      patientFullName: patients.fullName,
      patientSocialName: patients.socialName,
      patientCpf: patients.cpf,
      rightType: dataSubjectRequests.rightType,
      status: dataSubjectRequests.status,
      requestedAt: dataSubjectRequests.requestedAt,
      dueAt: dataSubjectRequests.dueAt,
      identityVerifiedAt: dataSubjectRequests.identityVerifiedAt,
      identityVerificationMethod: dataSubjectRequests.identityVerificationMethod,
      requestNotes: dataSubjectRequests.requestNotes,
      responseSummary: dataSubjectRequests.responseSummary,
      respondedAt: dataSubjectRequests.respondedAt,
      createdByUserId: dataSubjectRequests.createdByUserId,
      createdByName: creator.fullName,
      handledByUserId: dataSubjectRequests.handledByUserId,
      handledByName: handler.fullName,
      updatedAt: dataSubjectRequests.updatedAt,
    })
    .from(dataSubjectRequests)
    .innerJoin(patients, eq(dataSubjectRequests.patientId, patients.id))
    .innerJoin(creator, eq(dataSubjectRequests.createdByUserId, creator.id))
    .leftJoin(handler, eq(dataSubjectRequests.handledByUserId, handler.id))
    .where(eq(dataSubjectRequests.id, requestId))
    .limit(1);

  return row === undefined ? null : toDto(row, now);
}

/**
 * Registers a new LGPD Art. 18 data subject request for a clinic patient (`ADMIN`-only).
 * Automatically sets the statutory 15-day deadline (LGPD Art. 19, II) and records a fail-closed,
 * zero-PII `DATA_SUBJECT_REQUEST_CREATED` audit event.
 */
export async function createDataSubjectRequest(
  scope: TenantScope,
  actor: AuthActor,
  rawInput: CreateDataSubjectRequestInput,
  clientMeta: RequestClientMetadata,
): Promise<DataSubjectRequestItem> {
  await assertAdminPrivacyAccess(scope, actor, "create", clientMeta);
  const input = createDataSubjectRequestSchema.parse(rawInput);

  return scope.run(async (tx) => {
    await lockPatient(tx, input.patientId);
    const [patient] = await tx
      .select({ id: patients.id })
      .from(patients)
      .where(eq(patients.id, input.patientId))
      .limit(1);
    if (patient === undefined) {
      throw new PatientNotFoundError(input.patientId);
    }

    const now = new Date();
    const dueAt = new Date(now.getTime() + LGPD_ART_19_DEADLINE_DAYS * MS_PER_DAY);
    const verificationMethod = input.identityVerificationMethod ?? null;
    const identityVerifiedAt = verificationMethod !== null ? now : null;

    const [inserted] = await tx
      .insert(dataSubjectRequests)
      .values({
        patientId: input.patientId,
        rightType: input.rightType,
        status: "OPEN",
        requestedAt: now,
        dueAt,
        identityVerifiedAt,
        identityVerificationMethod: verificationMethod,
        requestNotes: input.requestNotes ?? null,
        createdByUserId: actor.userId,
        updatedAt: now,
      })
      .returning({ id: dataSubjectRequests.id });

    if (inserted === undefined) {
      throw new Error("Failed to insert data subject request");
    }

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "DATA_SUBJECT_REQUEST_CREATED",
      resourceType: "data_subject_request",
      resourceId: inserted.id,
      patientId: input.patientId,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: {
        rightType: input.rightType,
        status: "OPEN",
        identityVerified: identityVerifiedAt !== null,
      },
    });

    const item = await selectRequestItem(tx, inserted.id, now);
    if (item === null) {
      throw new DataSubjectRequestNotFoundError(inserted.id);
    }
    return item;
  });
}

/**
 * Lists LGPD Art. 18 data subject requests for the clinic (`ADMIN`-only), with status, overdue,
 * and patient filters. Audits `DATA_SUBJECT_REQUESTS_LISTED` with counts only (zero PII).
 */
export async function listDataSubjectRequests(
  scope: TenantScope,
  actor: AuthActor,
  rawQuery: ListDataSubjectRequestsQuery = {},
  clientMeta?: RequestClientMetadata,
): Promise<ListDataSubjectRequestsResult> {
  await assertAdminPrivacyAccess(scope, actor, "read", clientMeta);
  const query = listDataSubjectRequestsQuerySchema.parse(rawQuery);

  return scope.run(async (tx) => {
    const now = new Date();
    const conditions = [];

    if (query.status !== undefined) {
      conditions.push(eq(dataSubjectRequests.status, query.status));
    }
    if (query.patientId !== undefined) {
      conditions.push(eq(dataSubjectRequests.patientId, query.patientId));
    }
    if (query.overdue === true) {
      conditions.push(
        and(
          inArray(dataSubjectRequests.status, ["OPEN", "IN_PROGRESS"]),
          lt(dataSubjectRequests.dueAt, now),
        ),
      );
    } else if (query.overdue === false) {
      conditions.push(
        or(
          inArray(dataSubjectRequests.status, ["FULFILLED", "DENIED"]),
          sql`${dataSubjectRequests.dueAt} >= ${now}`,
        ),
      );
    }
    if (query.q !== undefined) {
      const escaped = query.q.replace(/[%_\\]/g, "\\$&");
      const pattern = `%${escaped}%`;
      const digits = query.q.replace(/\D/g, "");
      if (digits.length >= 3) {
        conditions.push(
          or(
            ilike(patients.fullName, pattern),
            ilike(patients.socialName, pattern),
            ilike(patients.cpf, `%${digits}%`),
          ),
        );
      } else {
        conditions.push(or(ilike(patients.fullName, pattern), ilike(patients.socialName, pattern)));
      }
    }

    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;
    const creator = alias(users, "dsr_list_creator");
    const handler = alias(users, "dsr_list_handler");

    const [countRow] = await tx
      .select({ total: sql<number>`count(*)::int` })
      .from(dataSubjectRequests)
      .innerJoin(patients, eq(dataSubjectRequests.patientId, patients.id))
      .where(whereClause);

    const [summaryRow] = await tx
      .select({
        openCount: sql<number>`count(*) FILTER (WHERE ${dataSubjectRequests.status} = 'OPEN')::int`,
        inProgressCount: sql<number>`count(*) FILTER (WHERE ${dataSubjectRequests.status} = 'IN_PROGRESS')::int`,
        overdueCount: sql<number>`count(*) FILTER (WHERE ${dataSubjectRequests.status} IN ('OPEN', 'IN_PROGRESS') AND ${dataSubjectRequests.dueAt} < ${now})::int`,
      })
      .from(dataSubjectRequests);

    const rows = await tx
      .select({
        id: dataSubjectRequests.id,
        patientId: dataSubjectRequests.patientId,
        patientFullName: patients.fullName,
        patientSocialName: patients.socialName,
        patientCpf: patients.cpf,
        rightType: dataSubjectRequests.rightType,
        status: dataSubjectRequests.status,
        requestedAt: dataSubjectRequests.requestedAt,
        dueAt: dataSubjectRequests.dueAt,
        identityVerifiedAt: dataSubjectRequests.identityVerifiedAt,
        identityVerificationMethod: dataSubjectRequests.identityVerificationMethod,
        requestNotes: dataSubjectRequests.requestNotes,
        responseSummary: dataSubjectRequests.responseSummary,
        respondedAt: dataSubjectRequests.respondedAt,
        createdByUserId: dataSubjectRequests.createdByUserId,
        createdByName: creator.fullName,
        handledByUserId: dataSubjectRequests.handledByUserId,
        handledByName: handler.fullName,
        updatedAt: dataSubjectRequests.updatedAt,
      })
      .from(dataSubjectRequests)
      .innerJoin(patients, eq(dataSubjectRequests.patientId, patients.id))
      .innerJoin(creator, eq(dataSubjectRequests.createdByUserId, creator.id))
      .leftJoin(handler, eq(dataSubjectRequests.handledByUserId, handler.id))
      .where(whereClause)
      .orderBy(
        sql`CASE WHEN ${dataSubjectRequests.status} IN ('OPEN', 'IN_PROGRESS') THEN 0 ELSE 1 END ASC`,
        asc(dataSubjectRequests.dueAt),
        desc(dataSubjectRequests.requestedAt),
      )
      .limit(query.limit)
      .offset(query.offset);

    const total = countRow?.total ?? 0;

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "DATA_SUBJECT_REQUESTS_LISTED",
      resourceType: "data_subject_request",
      resourceId: null,
      patientId: query.patientId ?? null,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: {
        returnedCount: rows.length,
        totalCount: total,
        statusFilter: query.status ?? null,
        overdueFilter: query.overdue ?? null,
        hasSearchQuery: query.q !== undefined,
      },
    });

    return {
      items: rows.map((row) => toDto(row, now)),
      total,
      limit: query.limit,
      offset: query.offset,
      summary: {
        openCount: summaryRow?.openCount ?? 0,
        inProgressCount: summaryRow?.inProgressCount ?? 0,
        overdueCount: summaryRow?.overdueCount ?? 0,
      },
    };
  });
}

/**
 * Fetches one LGPD Art. 18 data subject request by ID (`ADMIN`-only), auditing
 * `DATA_SUBJECT_REQUEST_VIEWED` with zero PII.
 */
export async function getDataSubjectRequestById(
  scope: TenantScope,
  actor: AuthActor,
  rawRequestId: string,
  clientMeta?: RequestClientMetadata,
): Promise<DataSubjectRequestItem> {
  const parsedIdCheck = dataSubjectRequestIdParamSchema.safeParse(rawRequestId);
  await assertAdminPrivacyAccess(
    scope,
    actor,
    "read",
    clientMeta,
    parsedIdCheck.success ? parsedIdCheck.data : null,
  );
  const requestId = dataSubjectRequestIdParamSchema.parse(rawRequestId);

  return scope.run(async (tx) => {
    const now = new Date();
    const item = await selectRequestItem(tx, requestId, now);
    if (item === null) {
      throw new DataSubjectRequestNotFoundError(requestId);
    }

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "DATA_SUBJECT_REQUEST_VIEWED",
      resourceType: "data_subject_request",
      resourceId: item.id,
      patientId: item.patientId,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: { rightType: item.rightType, status: item.status },
    });

    return item;
  });
}

/**
 * Updates an open/in-progress LGPD Art. 18 data subject request (`ADMIN`-only): records identity
 * verification, updates administrative notes or response summary, and transitions status.
 * Enforces identity verification and non-empty response summary before `FULFILLED` or `DENIED`.
 * Serializes concurrent updates with a row lock (`FOR NO KEY UPDATE`).
 */
export async function updateDataSubjectRequest(
  scope: TenantScope,
  actor: AuthActor,
  rawRequestId: string,
  rawInput: UpdateDataSubjectRequestInput,
  clientMeta: RequestClientMetadata,
): Promise<DataSubjectRequestItem> {
  const parsedIdCheck = dataSubjectRequestIdParamSchema.safeParse(rawRequestId);
  await assertAdminPrivacyAccess(
    scope,
    actor,
    "update",
    clientMeta,
    parsedIdCheck.success ? parsedIdCheck.data : null,
  );
  const requestId = dataSubjectRequestIdParamSchema.parse(rawRequestId);
  const input = updateDataSubjectRequestSchema.parse(rawInput);

  return scope.run(async (tx) => {
    const [existing] = await tx
      .select()
      .from(dataSubjectRequests)
      .where(eq(dataSubjectRequests.id, requestId))
      .for("no key update")
      .limit(1);

    if (existing === undefined) {
      throw new DataSubjectRequestNotFoundError(requestId);
    }
    if (isClosedDataSubjectRequestStatus(existing.status)) {
      throw new DataSubjectRequestConflictError("DATA_SUBJECT_REQUEST_ALREADY_CLOSED");
    }

    const now = new Date();
    const nextStatus = input.status ?? existing.status;
    if (!isValidDataSubjectRequestTransition(existing.status, nextStatus)) {
      throw new DataSubjectRequestConflictError("INVALID_STATUS_TRANSITION");
    }

    let nextVerificationMethod = existing.identityVerificationMethod;
    let nextVerifiedAt = existing.identityVerifiedAt;

    if (input.identityVerified === false || input.identityVerificationMethod === null) {
      nextVerificationMethod = null;
      nextVerifiedAt = null;
    } else if (input.identityVerificationMethod !== undefined) {
      nextVerificationMethod = input.identityVerificationMethod;
      nextVerifiedAt = existing.identityVerifiedAt ?? now;
    } else if (input.identityVerified === true) {
      if (nextVerificationMethod === null) {
        throw new DataSubjectRequestConflictError("IDENTITY_VERIFICATION_METHOD_REQUIRED");
      }
      nextVerifiedAt = existing.identityVerifiedAt ?? now;
    }

    const nextNotes = input.requestNotes !== undefined ? input.requestNotes : existing.requestNotes;
    const nextResponseSummary =
      input.responseSummary !== undefined ? input.responseSummary : existing.responseSummary;

    const closing = isClosedDataSubjectRequestStatus(nextStatus);
    if (closing) {
      if (nextVerifiedAt === null || nextVerificationMethod === null) {
        throw new DataSubjectRequestConflictError("IDENTITY_VERIFICATION_REQUIRED");
      }
      if (nextResponseSummary === null || nextResponseSummary.trim().length === 0) {
        throw new DataSubjectRequestConflictError("RESPONSE_SUMMARY_REQUIRED");
      }
    }

    const nextRespondedAt = closing ? now : null;
    const nextHandledByUserId =
      closing || nextStatus === "IN_PROGRESS" ? actor.userId : existing.handledByUserId;

    await tx
      .update(dataSubjectRequests)
      .set({
        status: nextStatus,
        identityVerifiedAt: nextVerifiedAt,
        identityVerificationMethod: nextVerificationMethod,
        requestNotes: nextNotes,
        responseSummary: nextResponseSummary,
        respondedAt: nextRespondedAt,
        handledByUserId: nextHandledByUserId,
        updatedAt: now,
      })
      .where(eq(dataSubjectRequests.id, requestId));

    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "DATA_SUBJECT_REQUEST_UPDATED",
      resourceType: "data_subject_request",
      resourceId: requestId,
      patientId: existing.patientId,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: {
        rightType: existing.rightType,
        previousStatus: existing.status,
        nextStatus,
        identityVerified: nextVerifiedAt !== null,
        hasResponseSummary: nextResponseSummary !== null && nextResponseSummary.length > 0,
      },
    });

    const updated = await selectRequestItem(tx, requestId, now);
    if (updated === null) {
      throw new DataSubjectRequestNotFoundError(requestId);
    }
    return updated;
  });
}
