import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "@/db";
import { parseClinicId } from "@/db/clinic-id";
import type { ClinicId } from "@/db/clinic-id";
import {
  clinics,
  rooms,
  sessions,
  specialties,
  userMfaRecoveryCodes,
  userRoles,
  userTermsAcceptances,
  users,
} from "@/db/schema";
import { createTenantScope } from "@/db/tenant-scope";
import type { TenantTx } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import { belongsToOtherClinic, clinicRolesOf } from "@/lib/admin/admin-user-access";
import {
  defaultCboCode,
  formatDefaultSignatureTitle,
  saveProfessionalProfile,
} from "@/lib/admin/admin-user-professional";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import { encryptMfaSecret } from "@/lib/auth/mfa/secret-crypto";
import { decodeBase32 } from "@/lib/auth/mfa/totp";
import { hashPassword } from "@/lib/auth/password";
import { CURRENT_PLATFORM_TERMS_VERSION } from "@/lib/privacy/platform-terms-content";
import {
  assertTenantContractApplied,
  ClinicProvisioningError,
  PLATFORM_ACTOR_ROLE,
  provisionClinic,
} from "./clinic-provisioning";
import type { ProvisioningSource } from "./clinic-provisioning";
import {
  REHEARSAL_ACCOUNTS,
  REHEARSAL_CLINIC_NAME,
  REHEARSAL_CLINIC_PROFILE,
  REHEARSAL_ROLES,
  REHEARSAL_TARGET,
  rehearsalEmail,
  rehearsalPayloadSchema,
} from "./rehearsal-clinic-profile";
import type {
  RehearsalAccountSecrets,
  RehearsalRole,
  RehearsalTarget,
} from "./rehearsal-clinic-profile";

/**
 * The rehearsal clinic's operator commands (docs/14), run as the schema owner like the other
 * clinic commands. They only ever touch the clinic named {@link REHEARSAL_CLINIC_NAME} at the
 * rehearsal slug and the four accounts of the rehearsal e-mail domain; nothing is deleted.
 */

export type RehearsalClinicErrorCode =
  "NOT_A_REHEARSAL_CLINIC" | "ACCOUNT_IN_ANOTHER_CLINIC" | "CLINIC_NOT_FOUND";

const ERROR_MESSAGES: Readonly<Record<RehearsalClinicErrorCode, string>> = {
  NOT_A_REHEARSAL_CLINIC:
    `The clinic at the rehearsal slug is not named "${REHEARSAL_CLINIC_NAME}": ` +
    "it is a real clinic, and the rehearsal commands never touch it.",
  ACCOUNT_IN_ANOTHER_CLINIC:
    "A rehearsal account also belongs to another clinic; its credentials are left as they are.",
  CLINIC_NOT_FOUND: "There is no rehearsal clinic to tear down.",
};

/** A refusal the operator can act on; its message names no personal data and no secret. */
export class RehearsalClinicError extends Error {
  constructor(readonly code: RehearsalClinicErrorCode) {
    super(ERROR_MESSAGES[code]);
    this.name = "RehearsalClinicError";
  }
}

interface RehearsalClinicRow {
  readonly clinicId: ClinicId;
  readonly displayName: string;
}

async function findRehearsalClinic(
  owner: AppDatabase,
  target: RehearsalTarget,
): Promise<RehearsalClinicRow | null> {
  const [row] = await owner
    .select({ id: clinics.id, displayName: clinics.displayName })
    .from(clinics)
    .where(eq(clinics.slug, target.slug))
    .limit(1);
  if (row === undefined) {
    return null;
  }
  if (row.displayName !== REHEARSAL_CLINIC_NAME) {
    throw new RehearsalClinicError("NOT_A_REHEARSAL_CLINIC");
  }
  return { clinicId: parseClinicId(row.id), displayName: row.displayName };
}

/** Creates the clinic unless it exists; a concurrent creator winning the race is fine. */
async function ensureRehearsalClinic(
  owner: AppDatabase,
  source: ProvisioningSource,
  target: RehearsalTarget,
): Promise<RehearsalClinicRow> {
  const existing = await findRehearsalClinic(owner, target);
  if (existing !== null) {
    return existing;
  }
  try {
    await provisionClinic(owner, {
      slug: target.slug,
      displayName: REHEARSAL_CLINIC_NAME,
      legalName: REHEARSAL_CLINIC_PROFILE.legalName,
      cnpj: REHEARSAL_CLINIC_PROFILE.cnpj,
      cnes: REHEARSAL_CLINIC_PROFILE.cnes,
      verificationPrefix: target.verificationPrefix,
      source,
    });
  } catch (error: unknown) {
    const lostRace =
      error instanceof ClinicProvisioningError &&
      (error.code === "SLUG_TAKEN" || error.code === "PREFIX_TAKEN");
    if (!lostRace) {
      throw error;
    }
  }
  const created = await findRehearsalClinic(owner, target);
  if (created === null) {
    // The prefix belongs to another clinic: say so rather than create a second one.
    throw new ClinicProvisioningError("PREFIX_TAKEN");
  }
  return created;
}

/**
 * Serializes every rehearsal command on the clinic of `tx` until the transaction ends, so a
 * provision and a teardown never interleave. The first lock either command takes.
 */
export async function lockRehearsalClinic(tx: TenantTx): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`rehearsal-clinic:${tx.__tenant}`}, 0))`,
  );
}

const accountRowSchema = z.object({ id: z.string() });

async function findAccountId(tx: TenantTx, email: string): Promise<string | null> {
  const result = await tx.execute(
    sql`SELECT id FROM ${users} WHERE lower(${users.email}) = ${email} LIMIT 1`,
  );
  const row = result.rows[0];
  return row === undefined ? null : accountRowSchema.parse(row).id;
}

/** The credentials the operator generated: password and an enrolled TOTP, nothing to replace. */
async function credentialColumns(secrets: RehearsalAccountSecrets) {
  return {
    passwordHash: await hashPassword(secrets.password),
    mustChangePassword: false,
    mfaEnabled: true,
    mfaSecretEnc: encryptMfaSecret(decodeBase32(secrets.totpSecret)),
    mfaLastUsedStep: null,
    isActive: true,
  };
}

async function revokeSessions(tx: TenantTx, userId: string, now: Date): Promise<void> {
  await tx
    .update(sessions)
    .set({ revokedAt: now })
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
}

async function saveClinicianProfile(
  tx: TenantTx,
  role: RehearsalRole,
  userId: string,
): Promise<void> {
  const { council, fullName } = REHEARSAL_ACCOUNTS[role];
  if (council === null) {
    return;
  }
  const [specialty] = await tx
    .select({ id: specialties.id })
    .from(specialties)
    // The schema owner bypasses RLS: the clinic is explicit.
    .where(and(eq(specialties.code, council.specialtyCode), eq(specialties.clinicId, tx.__tenant)));
  const [room] = await tx
    .select({ id: rooms.id })
    .from(rooms)
    .where(and(eq(rooms.code, council.roomCode), eq(rooms.clinicId, tx.__tenant)));
  if (specialty === undefined || room === undefined) {
    throw new Error("The rehearsal clinic lacks a template specialty or room");
  }
  await saveProfessionalProfile(tx, {
    userId,
    councilType: council.type,
    councilNumber: council.number,
    councilUf: "BA",
    rqeNumber: null,
    cboCode: defaultCboCode(council.type),
    defaultRoomId: room.id,
    signatureTitlePt: formatDefaultSignatureTitle(
      fullName,
      council.type,
      "BA",
      council.number,
      null,
    ),
    isActive: true,
    specialtyIds: [specialty.id],
  });
}

/**
 * Creates the account of `role` or, when it already exists (an earlier rehearsal), replaces its
 * credentials and reactivates it. An account that belongs to any other clinic is refused: the
 * command only ever sets credentials of accounts that exist for the rehearsal alone.
 */
async function upsertRehearsalAccount(
  tx: TenantTx,
  role: RehearsalRole,
  email: string,
  secrets: RehearsalAccountSecrets,
  context: { readonly now: Date; readonly source: ProvisioningSource },
): Promise<"CREATED" | "UPDATED"> {
  const { now, source } = context;
  const credentials = await credentialColumns(secrets);
  const existingId = await findAccountId(tx, email);
  let userId: string;
  if (existingId === null) {
    userId = generateUuidV7();
    await tx.insert(users).values({
      id: userId,
      email,
      fullName: REHEARSAL_ACCOUNTS[role].fullName,
      ...credentials,
    });
  } else {
    userId = existingId;
    if (await belongsToOtherClinic(tx, userId)) {
      throw new RehearsalClinicError("ACCOUNT_IN_ANOTHER_CLINIC");
    }
    await tx
      .update(users)
      .set({ ...credentials, updatedAt: now })
      .where(eq(users.id, userId));
    await tx.delete(userMfaRecoveryCodes).where(eq(userMfaRecoveryCodes.userId, userId));
    await revokeSessions(tx, userId, now);
  }
  await tx
    .insert(userRoles)
    .values({ userId, role })
    .onConflictDoNothing({ target: [userRoles.clinicId, userRoles.userId, userRoles.role] });
  await tx
    .insert(userTermsAcceptances)
    .values({ userId, termsVersion: CURRENT_PLATFORM_TERMS_VERSION })
    .onConflictDoNothing({
      target: [userTermsAcceptances.userId, userTermsAcceptances.termsVersion],
    });
  await saveClinicianProfile(tx, role, userId);
  const kind = existingId === null ? "CREATED" : "UPDATED";
  await recordAuditEvent(tx, {
    actorRole: PLATFORM_ACTOR_ROLE,
    action: "PLATFORM_CLINIC_MEMBER_ADDED",
    resourceType: "users",
    resourceId: userId,
    metadata: {
      source,
      rehearsal: true,
      roles: [role],
      accountCreated: kind === "CREATED",
      credentialsReset: kind === "UPDATED",
    },
  });
  return kind;
}

/** Puts the profile data a controlled prescription needs and makes the clinic ACTIVE. */
async function activateRehearsalClinic(
  tx: TenantTx,
  now: Date,
  source: ProvisioningSource,
): Promise<boolean> {
  const reactivated = await tx
    .update(clinics)
    .set({ status: "ACTIVE", updatedAt: now })
    .where(and(eq(clinics.id, tx.__tenant), ne(clinics.status, "ACTIVE")))
    .returning({ id: clinics.id });
  const { legalName: _legalName, cnpj: _cnpj, cnes: _cnes, ...contact } = REHEARSAL_CLINIC_PROFILE;
  await tx
    .update(clinics)
    .set({ ...contact, updatedAt: now })
    .where(eq(clinics.id, tx.__tenant));
  if (reactivated.length > 0) {
    await recordAuditEvent(tx, {
      actorRole: PLATFORM_ACTOR_ROLE,
      action: "PLATFORM_CLINIC_REACTIVATED",
      resourceType: "clinic",
      resourceId: tx.__tenant,
      metadata: { source, rehearsal: true },
    });
  }
  return reactivated.length > 0;
}

export interface ProvisionedRehearsalClinic {
  readonly clinicId: ClinicId;
  readonly slug: string;
  readonly reactivated: boolean;
  readonly created: number;
  readonly updated: number;
}

/**
 * `clinic-admin rehearsal-provision`: creates the rehearsal clinic (with the template specialties
 * and rooms) unless it exists, makes it ACTIVE, and gives each role's account the password and
 * TOTP secret of `payload`, generated on the operator's machine. Idempotent; the accounts
 * and their clinician profiles are written in one transaction.
 */
export async function provisionRehearsalClinic(
  owner: AppDatabase,
  payload: unknown,
  source: ProvisioningSource,
  target: RehearsalTarget = REHEARSAL_TARGET,
): Promise<ProvisionedRehearsalClinic> {
  const parsed = rehearsalPayloadSchema.parse(payload);
  await assertTenantContractApplied(owner);
  const clinic = await ensureRehearsalClinic(owner, source, target);
  return createTenantScope(clinic.clinicId, owner).run(async (tx) => {
    await lockRehearsalClinic(tx);
    const now = new Date();
    const reactivated = await activateRehearsalClinic(tx, now, source);
    let created = 0;
    for (const role of REHEARSAL_ROLES) {
      const email = rehearsalEmail(role, target);
      const kind = await upsertRehearsalAccount(tx, role, email, parsed.accounts[role], {
        now,
        source,
      });
      created += kind === "CREATED" ? 1 : 0;
    }
    return {
      clinicId: clinic.clinicId,
      slug: target.slug,
      reactivated,
      created,
      updated: REHEARSAL_ROLES.length - created,
    };
  });
}

export interface RehearsalTeardown {
  readonly clinicId: ClinicId;
  readonly suspended: boolean;
  readonly deactivated: number;
}

/**
 * `clinic-admin rehearsal-teardown`: suspends the rehearsal clinic (its public links, TVs and
 * privacy notice stop resolving) and deactivates its accounts, ending their sessions. Records,
 * documents and audit logs stay: they are immutable. Provisioning again restores everything.
 */
export async function teardownRehearsalClinic(
  owner: AppDatabase,
  source: ProvisioningSource,
  target: RehearsalTarget = REHEARSAL_TARGET,
): Promise<RehearsalTeardown> {
  await assertTenantContractApplied(owner);
  const clinic = await findRehearsalClinic(owner, target);
  if (clinic === null) {
    throw new RehearsalClinicError("CLINIC_NOT_FOUND");
  }
  return createTenantScope(clinic.clinicId, owner).run(async (tx) => {
    await lockRehearsalClinic(tx);
    const now = new Date();
    const suspended = await tx
      .update(clinics)
      .set({ status: "SUSPENDED", updatedAt: now })
      .where(and(eq(clinics.id, tx.__tenant), ne(clinics.status, "SUSPENDED")))
      .returning({ id: clinics.id });
    if (suspended.length > 0) {
      await recordAuditEvent(tx, {
        actorRole: PLATFORM_ACTOR_ROLE,
        action: "PLATFORM_CLINIC_SUSPENDED",
        resourceType: "clinic",
        resourceId: tx.__tenant,
        metadata: { source, rehearsal: true },
      });
    }
    let deactivated = 0;
    for (const role of REHEARSAL_ROLES) {
      const userId = await findAccountId(tx, rehearsalEmail(role, target));
      if (
        userId === null ||
        (await clinicRolesOf(tx, userId)).length === 0 ||
        (await belongsToOtherClinic(tx, userId))
      ) {
        continue;
      }
      const changed = await tx
        .update(users)
        .set({ isActive: false, updatedAt: now })
        .where(and(eq(users.id, userId), eq(users.isActive, true)))
        .returning({ id: users.id });
      await revokeSessions(tx, userId, now);
      if (changed.length > 0) {
        deactivated += 1;
        await recordAuditEvent(tx, {
          actorRole: PLATFORM_ACTOR_ROLE,
          action: "USER_UPDATED",
          resourceType: "users",
          resourceId: userId,
          metadata: { source, rehearsal: true, isActive: false },
        });
      }
    }
    return { clinicId: clinic.clinicId, suspended: suspended.length > 0, deactivated };
  });
}
