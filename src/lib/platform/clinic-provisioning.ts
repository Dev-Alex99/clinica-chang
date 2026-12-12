import { randomBytes } from "node:crypto";
import { and, eq, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import type { AppDatabase } from "@/db";
import { parseClinicId } from "@/db/clinic-id";
import type { ClinicId } from "@/db/clinic-id";
import { extractPgConstraint, extractPgErrorCode } from "@/db/pg-error";
import { clinics, sessions, USER_ROLES, userMfaRecoveryCodes, userRoles, users } from "@/db/schema";
import type { UserRole } from "@/db/schema";
import { createTenantScope } from "@/db/tenant-scope";
import type { TenantTx } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import { clinicRolesOf } from "@/lib/admin/admin-user-access";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import type { DbOrTx } from "@/lib/audit/audit-service";
import { hashPassword } from "@/lib/auth/password";
import { formatCnpj, isValidCnpj } from "@/lib/validators/br";
import { seedClinicTemplate } from "./clinic-template";

/**
 * Clinic provisioning (spec 02, D15). Every function takes the schema owner's handle
 * (`MIGRATION_DATABASE_URL`, a role that bypasses RLS), which the web server never holds: the
 * operator CLI, the deploy bootstrap, the dev seed and the test helpers are its only callers.
 */

/** Who provisioned: recorded in the audit metadata of every platform event. */
export type ProvisioningSource = "cli" | "seed" | "bootstrap" | "test";

/** `actor_role` of the audit events written by the platform operator, who has no account. */
export const PLATFORM_ACTOR_ROLE = "PLATFORM";

export type ClinicProvisioningErrorCode =
  | "CONTRACT_NOT_APPLIED"
  | "SLUG_TAKEN"
  | "PREFIX_TAKEN"
  | "CLINIC_NOT_FOUND"
  | "ACCOUNT_NOT_FOUND"
  | "EMAIL_TAKEN"
  | "ACCOUNT_WITHOUT_CLINIC"
  | "ACCOUNT_NAME_REQUIRED";

const ERROR_MESSAGES: Readonly<Record<ClinicProvisioningErrorCode, string>> = {
  CONTRACT_NOT_APPLIED:
    "The multi-tenancy contract migrations (0031/0032) are not applied to this database. " +
    "Deploy the release that contains them before creating or changing clinics.",
  SLUG_TAKEN: "Another clinic already uses this slug.",
  PREFIX_TAKEN: "Another clinic already uses this verification prefix.",
  CLINIC_NOT_FOUND: "No clinic has this id or slug.",
  ACCOUNT_NOT_FOUND: "No account has this e-mail.",
  EMAIL_TAKEN: "Another account already uses the new e-mail.",
  ACCOUNT_WITHOUT_CLINIC:
    "The account belongs to no clinic: there is no clinic to audit the change in.",
  ACCOUNT_NAME_REQUIRED: "The e-mail has no account yet: give the new account's full name.",
};

/** A refusal the operator can act on; its message names no personal data. */
export class ClinicProvisioningError extends Error {
  constructor(readonly code: ClinicProvisioningErrorCode) {
    super(ERROR_MESSAGES[code]);
    this.name = "ClinicProvisioningError";
  }
}

const contractProbeSchema = z.object({ applied: z.boolean() });

/**
 * Refuses to run unless the contract is in place: strict tenant policies (no expand-mode
 * "no scope sees everything" escape), `clinic_settings` dropped and RLS forced on `clinics`.
 * Before it, a second clinic would leak through the unscoped code still allowed then (D14).
 */
export async function assertTenantContractApplied(owner: AppDatabase): Promise<void> {
  const result = await owner.execute(sql`
    SELECT COALESCE((SELECT c.relforcerowsecurity FROM pg_class c WHERE c.oid = to_regclass('public.clinics')), false)
       AND to_regclass('public.clinic_settings') IS NULL
       AND EXISTS (SELECT 1 FROM pg_policy p WHERE p.polname = 'tenant_isolation')
       AND NOT EXISTS (
         SELECT 1 FROM pg_policy p
         WHERE p.polname = 'tenant_isolation' AND pg_get_expr(p.polqual, p.polrelid) LIKE '%IS NULL%'
       ) AS applied
  `);
  if (!contractProbeSchema.parse(result.rows[0]).applied) {
    throw new ClinicProvisioningError("CONTRACT_NOT_APPLIED");
  }
}

const emailSchema = z.string().trim().toLowerCase().email("Invalid e-mail.").max(255);
const fullNameSchema = z.string().trim().min(3, "Full name is too short.").max(200);

const accountSchema = z.object({ email: emailSchema, fullName: fullNameSchema.optional() });

export const clinicProfileSchema = z.object({
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .min(3)
    .max(60)
    .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Slug: lowercase letters, digits and single hyphens."),
  displayName: z.string().trim().min(3).max(120),
  legalName: z.string().trim().min(3).max(200),
  cnpj: z.string().trim().refine(isValidCnpj, "CNPJ inválido.").transform(formatCnpj),
  cnes: z
    .string()
    .trim()
    .regex(/^\d{7}$/, "CNES: 7 digits."),
  verificationPrefix: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{2,4}$/, "Verification prefix: 2 to 4 letters."),
});

const provisionClinicSchema = clinicProfileSchema.extend({
  id: z.string().uuid().optional(),
  admin: accountSchema.optional(),
  seedTemplate: z.boolean().default(true),
});

export type ProvisionClinicInput = z.input<typeof provisionClinicSchema> & {
  readonly source: ProvisioningSource;
};

/** The first ADMIN of a new clinic: never a member before, so always with a temporary password. */
export interface ProvisionedAdmin {
  readonly userId: string;
  /** How the account joined: created now, or an existing account whose credentials were reset. */
  readonly kind: "CREATED" | "LINKED";
  /** Shown once to the operator, then replaced at first login. */
  readonly temporaryPassword: string;
}

export interface ProvisionedClinic {
  readonly clinicId: ClinicId;
  readonly slug: string;
  readonly verificationPrefix: string;
  readonly admin: ProvisionedAdmin | null;
}

/** A random first password: 16 URL-safe characters, above the password policy minimum. */
export function generateTemporaryPassword(): string {
  return randomBytes(12).toString("base64url");
}

const accountRowSchema = z.object({ id: z.string() });

async function findAccountId(tx: DbOrTx, email: string): Promise<string | null> {
  const result = await tx.execute(
    sql`SELECT id FROM ${users} WHERE lower(${users.email}) = ${email} LIMIT 1`,
  );
  const row = result.rows[0];
  return row === undefined ? null : accountRowSchema.parse(row).id;
}

/**
 * Replaces the password of an existing account with a temporary one and clears its second factor
 * (marking it required), ending every open session: whoever knew the old credentials, such as
 * another clinic's ADMIN, can no longer use them, and the holder enrols anew at the next login.
 */
async function resetCredentials(
  tx: TenantTx,
  userId: string,
  temporaryPassword: string,
): Promise<void> {
  const now = new Date();
  await tx
    .update(users)
    .set({
      passwordHash: await hashPassword(temporaryPassword),
      mustChangePassword: true,
      mfaRequired: true,
      mfaEnabled: false,
      mfaSecretEnc: null,
      mfaLastUsedStep: null,
      updatedAt: now,
    })
    .where(eq(users.id, userId));
  await tx.delete(userMfaRecoveryCodes).where(eq(userMfaRecoveryCodes.userId, userId));
  await tx
    .update(sessions)
    .set({ revokedAt: now })
    .where(and(eq(sessions.userId, userId), isNull(sessions.revokedAt)));
}

/**
 * How {@link joinClinic} made the account a member of the clinic: `CREATED` (a new account) and
 * `LINKED` (an existing account, its credentials reset) carry the temporary password to hand over;
 * `ALREADY_MEMBER` changed no credentials.
 */
export type ClinicJoin =
  | {
      readonly kind: "CREATED" | "LINKED";
      readonly userId: string;
      readonly temporaryPassword: string;
      readonly grantedRoles: readonly UserRole[];
    }
  | {
      readonly kind: "ALREADY_MEMBER";
      readonly userId: string;
      readonly temporaryPassword: null;
      readonly grantedRoles: readonly UserRole[];
    };

/** The `accountCreated` / `credentialsReset` audit metadata of a join. */
export function joinAuditMetadata(join: ClinicJoin): {
  accountCreated: boolean;
  credentialsReset: boolean;
} {
  return { accountCreated: join.kind === "CREATED", credentialsReset: join.kind === "LINKED" };
}

/**
 * The only way the operator makes an account a member of the clinic of `tx` with `roles`.
 * A new e-mail gets its account with a temporary password it must replace at first login. An
 * existing account that was not yet a member keeps its name but gets a new temporary password
 * and loses its second factor (marked required), ending its sessions: whoever knew the old
 * password (say, the ADMIN of the account's other clinic, who may reset it) cannot follow it into
 * this clinic. A current member only gains the roles it lacked; its credentials stay as they are.
 */
export async function joinClinic(
  tx: TenantTx,
  account: { readonly email: string; readonly fullName?: string },
  roles: readonly UserRole[],
): Promise<ClinicJoin> {
  const existingId = await findAccountId(tx, account.email);
  if (existingId === null) {
    if (account.fullName === undefined) {
      throw new ClinicProvisioningError("ACCOUNT_NAME_REQUIRED");
    }
    const temporaryPassword = generateTemporaryPassword();
    const userId = generateUuidV7();
    await tx.insert(users).values({
      id: userId,
      email: account.email,
      passwordHash: await hashPassword(temporaryPassword),
      fullName: account.fullName,
      mustChangePassword: true,
    });
    const grantedRoles = await grantClinicRoles(tx, userId, roles);
    return { kind: "CREATED", userId, temporaryPassword, grantedRoles };
  }
  if ((await clinicRolesOf(tx, existingId)).length > 0) {
    const grantedRoles = await grantClinicRoles(tx, existingId, roles);
    return { kind: "ALREADY_MEMBER", userId: existingId, temporaryPassword: null, grantedRoles };
  }
  const temporaryPassword = generateTemporaryPassword();
  await resetCredentials(tx, existingId, temporaryPassword);
  const grantedRoles = await grantClinicRoles(tx, existingId, roles);
  return { kind: "LINKED", userId: existingId, temporaryPassword, grantedRoles };
}

/** Grants `roles` in the clinic of `tx`; roles already held stay as they are. Returns the new ones. */
async function grantClinicRoles(
  tx: TenantTx,
  userId: string,
  roles: readonly UserRole[],
): Promise<readonly UserRole[]> {
  const granted: UserRole[] = [];
  for (const role of roles) {
    const inserted = await tx
      .insert(userRoles)
      .values({ userId, role })
      .onConflictDoNothing({ target: [userRoles.clinicId, userRoles.userId, userRoles.role] })
      .returning({ role: userRoles.role });
    granted.push(...inserted.map((row) => row.role));
  }
  return granted;
}

/** Roles as an operator types them (any case); only the stored enum values pass. */
export const userRolesSchema = z
  .array(z.string().trim().toUpperCase().pipe(z.enum(USER_ROLES)))
  .min(1);

function conflictOf(error: unknown): ClinicProvisioningError | null {
  if (extractPgErrorCode(error) !== "23505") {
    return null;
  }
  switch (extractPgConstraint(error)) {
    case "clinics_slug_unique":
      return new ClinicProvisioningError("SLUG_TAKEN");
    case "clinics_verification_prefix_unique":
      return new ClinicProvisioningError("PREFIX_TAKEN");
    default:
      return null;
  }
}

/**
 * Creates a clinic with its profile, the template specialties and rooms, and its first ADMIN
 * (created, or linked with new credentials when the e-mail already has an account), auditing `PLATFORM_*` events in
 * the new clinic. One transaction: a duplicate slug or prefix leaves nothing behind.
 */
export async function provisionClinic(
  owner: AppDatabase,
  input: ProvisionClinicInput,
): Promise<ProvisionedClinic> {
  const parsed = provisionClinicSchema.parse(input);
  await assertTenantContractApplied(owner);
  const clinicId = parseClinicId(parsed.id ?? generateUuidV7());

  try {
    return await createTenantScope(clinicId, owner).run(async (tx) => {
      await tx.insert(clinics).values({
        id: clinicId,
        slug: parsed.slug,
        displayName: parsed.displayName,
        legalName: parsed.legalName,
        cnpj: parsed.cnpj,
        cnes: parsed.cnes,
        verificationPrefix: parsed.verificationPrefix,
      });
      if (parsed.seedTemplate) {
        await seedClinicTemplate(tx);
      }
      await recordAuditEvent(tx, {
        actorRole: PLATFORM_ACTOR_ROLE,
        action: "PLATFORM_CLINIC_CREATED",
        resourceType: "clinic",
        resourceId: clinicId,
        metadata: {
          source: input.source,
          slug: parsed.slug,
          verificationPrefix: parsed.verificationPrefix,
          templateSeeded: parsed.seedTemplate,
        },
      });
      const clinic = { clinicId, slug: parsed.slug, verificationPrefix: parsed.verificationPrefix };
      if (parsed.admin === undefined) {
        return { ...clinic, admin: null };
      }
      const joined = await joinClinic(
        tx,
        {
          email: parsed.admin.email,
          ...(parsed.admin.fullName === undefined ? {} : { fullName: parsed.admin.fullName }),
        },
        ["ADMIN"],
      );
      await recordAuditEvent(tx, {
        actorRole: PLATFORM_ACTOR_ROLE,
        action: "PLATFORM_CLINIC_MEMBER_ADDED",
        resourceType: "users",
        resourceId: joined.userId,
        metadata: { source: input.source, roles: ["ADMIN"], ...joinAuditMetadata(joined) },
      });
      if (joined.kind === "ALREADY_MEMBER") {
        throw new Error("A clinic created in this transaction cannot have members yet");
      }
      return {
        ...clinic,
        admin: {
          userId: joined.userId,
          kind: joined.kind,
          temporaryPassword: joined.temporaryPassword,
        },
      };
    });
  } catch (error: unknown) {
    throw conflictOf(error) ?? error;
  }
}
