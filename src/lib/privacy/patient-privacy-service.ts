import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { lockPatient } from "@/db/row-locks";
import { patientPrivacyRecords, patients } from "@/db/schema";
import type { PatientPrivacyRecord } from "@/db/schema";
import type { TenantScope, TenantTx } from "@/db/tenant-scope";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { assertAuthorized } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { patientIdParamSchema } from "@/lib/patients/patient-schemas";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import {
  OPTIONAL_CONSENT_SUBJECTS,
  PRIVACY_DECLARANTS,
  PRIVACY_RECORD_SUBJECTS,
  PRIVACY_TEXT_VERSION,
} from "./privacy-record-kinds";
import type {
  OptionalConsentSubject,
  PrivacyDeclarant,
  PrivacyRecordAction,
  PrivacyRecordChannel,
  PrivacyRecordSubject,
} from "./privacy-record-kinds";

/** Current state of one subject: its latest record, or `NONE` ("sem registro"). */
export type PrivacySubjectStatus = "NONE" | PrivacyRecordAction;

export interface PrivacySubjectState {
  readonly subject: PrivacyRecordSubject;
  readonly status: PrivacySubjectStatus;
  readonly recordedAt: Date | null;
  readonly channel: PrivacyRecordChannel | null;
  readonly declarant: PrivacyDeclarant | null;
  readonly textVersion: string | null;
}

export interface PrivacyHistoryEntry {
  readonly id: string;
  readonly subject: PrivacyRecordSubject;
  readonly action: PrivacyRecordAction;
  readonly recordedAt: Date;
  readonly channel: PrivacyRecordChannel;
  readonly declarant: PrivacyDeclarant;
  readonly textVersion: string;
}

export interface PatientPrivacySummary {
  readonly patientId: string;
  /** Text version a new record would carry. */
  readonly currentTextVersion: string;
  /** One entry per subject, in {@link PRIVACY_RECORD_SUBJECTS} order. */
  readonly subjects: readonly PrivacySubjectState[];
  /** Every record, newest first. */
  readonly history: readonly PrivacyHistoryEntry[];
}

export type PrivacyConflictCode =
  | "PRIVACY_NOTICE_ALREADY_ACKNOWLEDGED"
  | "PRIVACY_CONSENT_ALREADY_GRANTED"
  | "PRIVACY_CONSENT_NOT_GRANTED";

const CONFLICT_MESSAGES: Readonly<Record<PrivacyConflictCode, string>> = {
  PRIVACY_NOTICE_ALREADY_ACKNOWLEDGED:
    "A ciência do aviso de privacidade desta versão já está registrada para este paciente.",
  PRIVACY_CONSENT_ALREADY_GRANTED: "Este consentimento já está registrado como autorizado.",
  PRIVACY_CONSENT_NOT_GRANTED:
    "Este consentimento não está autorizado; não há o que revogar. Recarregue a ficha.",
};

/** 409: the request does not fit the patient's current state (often another desk got there first). */
export class PrivacyRecordConflictError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code: PrivacyConflictCode;
  public readonly userMessagePtBr: string;

  constructor(code: PrivacyConflictCode) {
    super(`Privacy record conflict: ${code}`);
    this.name = "PrivacyRecordConflictError";
    this.code = code;
    this.userMessagePtBr = CONFLICT_MESSAGES[code];
  }
}

const OPTIONAL_CONSENT_SET: ReadonlySet<string> = new Set(OPTIONAL_CONSENT_SUBJECTS);

const privacyEventSchema = z
  .object({
    subject: z.enum(PRIVACY_RECORD_SUBJECTS, {
      errorMap: () => ({ message: "Item de privacidade inválido." }),
    }),
    action: z.enum(["ACKNOWLEDGED", "GRANTED", "REVOKED"], {
      errorMap: () => ({ message: "Ação inválida." }),
    }),
  })
  .strict()
  .refine(
    (event) =>
      event.subject === "PRIVACY_NOTICE"
        ? event.action === "ACKNOWLEDGED"
        : event.action !== "ACKNOWLEDGED",
    {
      message:
        "A ação não corresponde ao item: o aviso recebe ciência; consentimentos são autorizados ou revogados.",
    },
  );

export const recordPatientPrivacySchema = z
  .object({
    declarant: z.enum(PRIVACY_DECLARANTS, {
      errorMap: () => ({ message: "Informe quem fez a declaração: o paciente ou o responsável." }),
    }),
    events: z
      .array(privacyEventSchema)
      .min(1, "Marque ao menos um item para registrar.")
      .max(PRIVACY_RECORD_SUBJECTS.length)
      .refine((events) => new Set(events.map((event) => event.subject)).size === events.length, {
        message: "Cada item pode aparecer uma só vez.",
      }),
  })
  .strict();

export type RecordPatientPrivacyInput = z.input<typeof recordPatientPrivacySchema>;

function resolveActorRole(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

function toHistoryEntry(row: PatientPrivacyRecord): PrivacyHistoryEntry {
  return {
    id: row.id,
    subject: row.subject,
    action: row.action,
    recordedAt: row.recordedAt,
    channel: row.channel,
    declarant: row.declarant,
    textVersion: row.textVersion,
  };
}

/** The patient's records, newest first (ties broken by the time-ordered UUIDv7 id). */
async function readHistory(tx: TenantTx, patientId: string): Promise<PrivacyHistoryEntry[]> {
  const rows = await tx
    .select()
    .from(patientPrivacyRecords)
    .where(eq(patientPrivacyRecords.patientId, patientId))
    .orderBy(desc(patientPrivacyRecords.recordedAt), desc(patientPrivacyRecords.id));
  return rows.map(toHistoryEntry);
}

function summarize(
  patientId: string,
  history: readonly PrivacyHistoryEntry[],
): PatientPrivacySummary {
  return {
    patientId,
    currentTextVersion: PRIVACY_TEXT_VERSION,
    subjects: PRIVACY_RECORD_SUBJECTS.map((subject) => {
      const latest = history.find((entry) => entry.subject === subject);
      return latest === undefined
        ? {
            subject,
            status: "NONE",
            recordedAt: null,
            channel: null,
            declarant: null,
            textVersion: null,
          }
        : {
            subject,
            status: latest.action,
            recordedAt: latest.recordedAt,
            channel: latest.channel,
            declarant: latest.declarant,
            textVersion: latest.textVersion,
          };
    }),
    history,
  };
}

/** Why `action` cannot follow the subject's latest record, or `null` when it may. */
function conflictOf(
  subject: PrivacyRecordSubject,
  action: PrivacyRecordAction,
  latest: PrivacyHistoryEntry | undefined,
): PrivacyConflictCode | null {
  if (subject === "PRIVACY_NOTICE") {
    return latest !== undefined && latest.textVersion === PRIVACY_TEXT_VERSION
      ? "PRIVACY_NOTICE_ALREADY_ACKNOWLEDGED"
      : null;
  }
  const granted = latest?.action === "GRANTED";
  if (action === "GRANTED" && granted) return "PRIVACY_CONSENT_ALREADY_GRANTED";
  if (action === "REVOKED" && !granted) return "PRIVACY_CONSENT_NOT_GRANTED";
  return null;
}

async function assertPatientVisible(tx: TenantTx, patientId: string): Promise<void> {
  const [patient] = await tx
    .select({ id: patients.id })
    .from(patients)
    .where(eq(patients.id, patientId))
    .limit(1);
  if (patient === undefined) {
    throw new PatientNotFoundError(patientId);
  }
}

/**
 * The patient's privacy notice acknowledgement and optional consents (reception's ficha), with
 * a fail-closed `PATIENT_PRIVACY_RECORDS_VIEWED` audit event. Anyone who may read the patient's
 * cadastro may read it.
 */
export async function getPatientPrivacy(
  scope: TenantScope,
  actor: AuthActor,
  rawPatientId: string,
  clientMeta?: RequestClientMetadata,
): Promise<PatientPrivacySummary> {
  assertAuthorized(actor, "patients", "read");
  const patientId = patientIdParamSchema.parse(rawPatientId);

  return scope.run(async (tx) => {
    await assertPatientVisible(tx, patientId);
    const history = await readHistory(tx, patientId);
    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "PATIENT_PRIVACY_RECORDS_VIEWED",
      resourceType: "patient_privacy_record",
      resourceId: patientId,
      patientId,
      ipAddress: clientMeta?.ipAddress ?? null,
      userAgent: clientMeta?.userAgent ?? null,
      metadata: { recordCount: history.length },
    });
    return summarize(patientId, history);
  });
}

/**
 * Records, at the reception, what the patient (or guardian) declared: the notice's acknowledgement
 * and optional consents granted or revoked. The staff member is the recorder. Rows are appended
 * under the patient's lock (row-locks level 5), so two desks cannot grant or revoke twice; a
 * request that no longer fits the latest state is a 409 and writes nothing.
 */
export async function recordPatientPrivacy(
  scope: TenantScope,
  actor: AuthActor,
  rawPatientId: string,
  rawInput: RecordPatientPrivacyInput,
  clientMeta: RequestClientMetadata,
): Promise<PatientPrivacySummary> {
  assertAuthorized(actor, "patients", "update");
  const patientId = patientIdParamSchema.parse(rawPatientId);
  const input = recordPatientPrivacySchema.parse(rawInput);

  return scope.run(async (tx) => {
    await lockPatient(tx, patientId);
    await assertPatientVisible(tx, patientId);
    const before = await readHistory(tx, patientId);
    for (const event of input.events) {
      const conflict = conflictOf(
        event.subject,
        event.action,
        before.find((entry) => entry.subject === event.subject),
      );
      if (conflict !== null) {
        throw new PrivacyRecordConflictError(conflict);
      }
    }

    const recordedAt = new Date();
    await tx.insert(patientPrivacyRecords).values(
      input.events.map((event) => ({
        patientId,
        subject: event.subject,
        action: event.action,
        textVersion: PRIVACY_TEXT_VERSION,
        channel: "RECEPTION" as const,
        declarant: input.declarant,
        recordedByUserId: actor.userId,
        recordedAt,
      })),
    );
    await recordAuditEvent(tx, {
      actorId: actor.userId,
      actorRole: resolveActorRole(actor),
      action: "PATIENT_PRIVACY_RECORDED",
      resourceType: "patient_privacy_record",
      resourceId: patientId,
      patientId,
      ipAddress: clientMeta.ipAddress,
      userAgent: clientMeta.userAgent,
      metadata: {
        channel: "RECEPTION",
        declarant: input.declarant,
        textVersion: PRIVACY_TEXT_VERSION,
        events: input.events.map((event) => `${event.subject}:${event.action}`),
      },
    });
    return summarize(patientId, await readHistory(tx, patientId));
  });
}

export interface OnboardingPrivacyDeclaration {
  readonly patientId: string;
  readonly onboardingLinkId: string;
  readonly declarant: PrivacyDeclarant;
  readonly optionalConsents: readonly OptionalConsentSubject[];
  readonly ipAddress: string | null;
  readonly recordedAt: Date;
}

/**
 * Inside the pre-cadastro's transaction: appends the notice's acknowledgement and each optional
 * consent the patient ticked, channel `ONBOARDING_LINK` with the link and the IP (as the TCLE keeps
 * `signer_ip`). What the patient already has (the notice of this version, a consent still granted)
 * is not repeated. Returns what was appended, for the caller's audit metadata.
 */
export async function recordOnboardingPrivacy(
  tx: TenantTx,
  declaration: OnboardingPrivacyDeclaration,
): Promise<readonly PrivacyRecordSubject[]> {
  await lockPatient(tx, declaration.patientId);
  const before = await readHistory(tx, declaration.patientId);
  const wanted: { subject: PrivacyRecordSubject; action: PrivacyRecordAction }[] = [
    { subject: "PRIVACY_NOTICE", action: "ACKNOWLEDGED" },
    ...declaration.optionalConsents
      .filter((subject) => OPTIONAL_CONSENT_SET.has(subject))
      .map((subject) => ({ subject, action: "GRANTED" as const })),
  ];
  const toAppend = wanted.filter(
    (event) =>
      conflictOf(
        event.subject,
        event.action,
        before.find((entry) => entry.subject === event.subject),
      ) === null,
  );
  if (toAppend.length === 0) {
    return [];
  }
  await tx.insert(patientPrivacyRecords).values(
    toAppend.map((event) => ({
      patientId: declaration.patientId,
      subject: event.subject,
      action: event.action,
      textVersion: PRIVACY_TEXT_VERSION,
      channel: "ONBOARDING_LINK" as const,
      declarant: declaration.declarant,
      onboardingLinkId: declaration.onboardingLinkId,
      ipAddress: declaration.ipAddress,
      recordedAt: declaration.recordedAt,
    })),
  );
  return toAppend.map((event) => event.subject);
}
