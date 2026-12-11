import { and, asc, eq, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { platformTransaction } from "@/db";
import type { AppDatabase, PlatformDb } from "@/db";
import { isClinicId, parseClinicId } from "@/db/clinic-id";
import type { ClinicId } from "@/db/clinic-id";
import { extractPgConstraint, extractPgErrorCode } from "@/db/pg-error";
import { CLINIC_STATUSES, clinicInvitations, clinics, sessions, users } from "@/db/schema";
import type { ClinicStatus, UserRole } from "@/db/schema";
import { createTenantScope } from "@/db/tenant-scope";
import { recordAuditEvent, recordPlatformAuditEvent } from "@/lib/audit/audit-service";
import { hashPassword } from "@/lib/auth/password";
import {
  assertTenantContractApplied,
  ClinicProvisioningError,
  generateTemporaryPassword,
  joinAuditMetadata,
  joinClinic,
  PLATFORM_ACTOR_ROLE,
  userRolesSchema,
} from "./clinic-provisioning";
import type { ProvisioningSource } from "./clinic-provisioning";

/**
 * Operator commands on existing clinics and accounts (spec 02, D15), run as the schema owner like
 * `provisionClinic`. Each change is audited as `PLATFORM_*`.
 */

export interface ClinicSummary {
  readonly clinicId: ClinicId;
  readonly slug: string;
  readonly status: ClinicStatus;
}

const emailSchema = z.string().trim().toLowerCase().email("Invalid e-mail.").max(255);

/** Every clinic, in slug order. Only the owner sees them all: the app role sees none unscoped. */
export async function listClinics(owner: AppDatabase): Promise<readonly ClinicSummary[]> {
  const rows = await owner
    .select({ id: clinics.id, slug: clinics.slug, status: clinics.status })
    .from(clinics)
    .orderBy(asc(clinics.slug));
  return rows.map((row) => ({
    clinicId: parseClinicId(row.id),
    slug: row.slug,
    status: row.status,
  }));
}

/** The clinic an operator names by id or by slug. */
export async function findClinic(owner: AppDatabase, reference: string): Promise<ClinicSummary> {
  const normalized = reference.trim().toLowerCase();
  const [row] = await owner
    .select({ id: clinics.id, slug: clinics.slug, status: clinics.status })
    .from(clinics)
    .where(isClinicId(normalized) ? eq(clinics.id, normalized) : eq(clinics.slug, normalized))
    .limit(1);
  if (row === undefined) {
    throw new ClinicProvisioningError("CLINIC_NOT_FOUND");
  }
  return { clinicId: parseClinicId(row.id), slug: row.slug, status: row.status };
}

const addClinicMemberSchema = z.object({
  clinic: z.string().trim().min(1),
  email: emailSchema,
  fullName: z.string().trim().min(3, "Full name is too short.").max(200).optional(),
  roles: userRolesSchema,
});

export type AddClinicMemberInput = z.input<typeof addClinicMemberSchema> & {
  readonly source: ProvisioningSource;
};

export interface AddedClinicMember {
  readonly clinicId: ClinicId;
  readonly userId: string;
  /**
   * Set for an account created now and for an existing account that joined now (its credentials
   * were reset); it must be replaced at first login. Null when the account already was a member.
   */
  readonly temporaryPassword: string | null;
  /** Roles granted now; roles the account already held in the clinic are not repeated. */
  readonly grantedRoles: readonly UserRole[];
}

/**
 * Makes the account with this e-mail a member of the clinic with `roles`, creating the account
 * (with a temporary password) when the e-mail has none. An existing account keeps its name; if it
 * was not a member yet, its password and second factor are reset (see {@link joinClinic}). A
 * professional profile is completed afterwards by the clinic's ADMIN.
 */
export async function addClinicMember(
  owner: AppDatabase,
  input: AddClinicMemberInput,
): Promise<AddedClinicMember> {
  const parsed = addClinicMemberSchema.parse(input);
  await assertTenantContractApplied(owner);
  const { clinicId } = await findClinic(owner, parsed.clinic);
  return createTenantScope(clinicId, owner).run(async (tx) => {
    const joined = await joinClinic(
      tx,
      {
        email: parsed.email,
        ...(parsed.fullName === undefined ? {} : { fullName: parsed.fullName }),
      },
      parsed.roles,
    );
    await recordAuditEvent(tx, {
      actorRole: PLATFORM_ACTOR_ROLE,
      action: "PLATFORM_CLINIC_MEMBER_ADDED",
      resourceType: "users",
      resourceId: joined.userId,
      metadata: {
        source: input.source,
        roles: joined.grantedRoles,
        ...joinAuditMetadata(joined),
      },
    });
    return {
      clinicId,
      userId: joined.userId,
      temporaryPassword: joined.temporaryPassword,
      grantedRoles: joined.grantedRoles,
    };
  });
}

const setClinicStatusSchema = z.object({
  clinic: z.string().trim().min(1),
  status: z.enum(CLINIC_STATUSES),
});

export type SetClinicStatusInput = z.input<typeof setClinicStatusSchema> & {
  readonly source: ProvisioningSource;
};

/**
 * Suspends or reactivates a clinic. While it is suspended its members' sessions have no clinic
 * (the API answers 409, pages go to the clinic picker) and its public links and TVs stop resolving
 * (the locators only answer for ACTIVE clinics). Sessions are left as they are, so reactivating
 * restores them. Setting the status a clinic already has changes and audits nothing.
 */
export async function setClinicStatus(
  owner: AppDatabase,
  input: SetClinicStatusInput,
): Promise<{ readonly changed: boolean }> {
  const parsed = setClinicStatusSchema.parse(input);
  await assertTenantContractApplied(owner);
  const { clinicId } = await findClinic(owner, parsed.clinic);
  return createTenantScope(clinicId, owner).run(async (tx) => {
    const updated = await tx
      .update(clinics)
      .set({ status: parsed.status, updatedAt: new Date() })
      .where(and(eq(clinics.id, clinicId), ne(clinics.status, parsed.status)))
      .returning({ id: clinics.id });
    if (updated.length === 0) {
      return { changed: false };
    }
    await recordAuditEvent(tx, {
      actorRole: PLATFORM_ACTOR_ROLE,
      action:
        parsed.status === "SUSPENDED" ? "PLATFORM_CLINIC_SUSPENDED" : "PLATFORM_CLINIC_REACTIVATED",
      resourceType: "clinic",
      resourceId: clinicId,
      metadata: { source: input.source },
    });
    return { changed: true };
  });
}

const updatePlatformAccountSchema = z
  .object({
    email: emailSchema,
    newEmail: emailSchema.optional(),
    fullName: z.string().trim().min(3, "Full name is too short.").max(200).optional(),
    resetPassword: z.boolean().default(false),
  })
  .refine(
    (value) => value.fullName !== undefined || value.newEmail !== undefined || value.resetPassword,
    { message: "Give a new full name, a new e-mail, a password reset, or any of them." },
  );

/** The unique index on `users.email`: another account took the e-mail concurrently. */
function emailTakenConflict(error: unknown): boolean {
  return (
    extractPgErrorCode(error) === "23505" && extractPgConstraint(error) === "users_email_unique"
  );
}

export type UpdatePlatformAccountInput = z.input<typeof updatePlatformAccountSchema> & {
  readonly source: ProvisioningSource;
};

/**
 * Changes an account's global data, which no clinic's ADMIN may edit once the account belongs to
 * several clinics (D2): its full name, its login e-mail and, on request, a temporary password that
 * must be replaced at the next login. A new e-mail or password revokes every open session. An
 * e-mail another account uses is refused (`EMAIL_TAKEN`), also when it is taken concurrently.
 * Audited as a platform event (no clinic), with no e-mail in it.
 */
export async function updatePlatformAccount(
  owner: PlatformDb,
  input: UpdatePlatformAccountInput,
): Promise<{ readonly userId: string; readonly temporaryPassword: string | null }> {
  const parsed = updatePlatformAccountSchema.parse(input);
  const newEmail = parsed.newEmail;
  const temporaryPassword = parsed.resetPassword ? generateTemporaryPassword() : null;
  const passwordHash = temporaryPassword === null ? null : await hashPassword(temporaryPassword);
  try {
    return await platformTransaction(owner, async (tx) => {
      if (newEmail !== undefined) {
        const [holder] = await tx
          .select({ id: users.id })
          .from(users)
          .where(
            and(
              sql`lower(${users.email}) = ${newEmail}`,
              sql`lower(${users.email}) <> ${parsed.email}`,
            ),
          )
          .limit(1);
        if (holder !== undefined) {
          throw new ClinicProvisioningError("EMAIL_TAKEN");
        }
      }
      const now = new Date();
      const [updated] = await tx
        .update(users)
        .set({
          updatedAt: now,
          ...(parsed.fullName === undefined ? {} : { fullName: parsed.fullName }),
          ...(newEmail === undefined ? {} : { email: newEmail }),
          ...(passwordHash === null ? {} : { passwordHash, mustChangePassword: true }),
        })
        .where(sql`lower(${users.email}) = ${parsed.email}`)
        .returning({ id: users.id });
      if (updated === undefined) {
        throw new ClinicProvisioningError("ACCOUNT_NOT_FOUND");
      }
      if (passwordHash !== null || newEmail !== undefined) {
        await tx
          .update(sessions)
          .set({ revokedAt: now })
          .where(and(eq(sessions.userId, updated.id), isNull(sessions.revokedAt)));
      }
      if (newEmail !== undefined) {
        // Pending invitations follow the account: its holder accepts them with the new e-mail.
        await tx
          .update(clinicInvitations)
          .set({ email: newEmail })
          .where(
            and(eq(clinicInvitations.email, parsed.email), isNull(clinicInvitations.acceptedAt)),
          );
      }
      await recordPlatformAuditEvent(tx, {
        actorRole: PLATFORM_ACTOR_ROLE,
        action: "PLATFORM_ACCOUNT_UPDATED",
        resourceType: "users",
        resourceId: updated.id,
        metadata: {
          source: input.source,
          nameChanged: parsed.fullName !== undefined,
          passwordReset: parsed.resetPassword,
          ...(newEmail === undefined ? {} : { emailChanged: true }),
        },
      });
      return { userId: updated.id, temporaryPassword };
    });
  } catch (error: unknown) {
    if (emailTakenConflict(error)) {
      throw new ClinicProvisioningError("EMAIL_TAKEN");
    }
    throw error;
  }
}
