import { and, asc, eq, inArray, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import { getDb } from "@/db";
import type { AppDatabase } from "@/db";
import {
  professionals,
  professionalSchedules,
  professionalSpecialties,
  sessions,
  userRoles,
  users,
} from "@/db/schema";
import { COUNCIL_TYPES } from "@/db/schema/enums";
import type { CouncilType } from "@/db/schema/enums";
import { generateUuidV7 } from "@/db/uuid";
import { recordAuditEvent } from "@/lib/audit/audit-service";
import type { DbOrTx } from "@/lib/audit/audit-service";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "@/lib/auth/password-policy";
import { hashPassword } from "@/lib/auth/password";
import { assertAuthorized, AuthorizationError } from "@/lib/auth/rbac";
import { roleSchema } from "@/lib/auth/roles";
import type { AuthActor, Role } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";

export const DEFAULT_USER_EMAIL_DOMAIN = "clinicachang.cloud";

const USERNAME_PATTERN = /^[a-z0-9._-]+$/i;
const EMAIL_VALIDATOR = z.string().email();
const UUID_SCHEMA = z.string().uuid("ID de usuário inválido.");

const DEFAULT_CBO_DOCTOR = "225125";
const DEFAULT_CBO_PSYCHOLOGIST = "251510";

export const createAdminUserSchema = z
  .object({
    identifier: z
      .string()
      .trim()
      .min(2, "Informe o usuário ou e-mail (mínimo 2 caracteres).")
      .max(255, "Usuário ou e-mail muito longo."),
    fullName: z
      .string()
      .trim()
      .min(2, "Informe o nome completo.")
      .max(200, "Nome completo muito longo."),
    password: z
      .string()
      .min(MIN_PASSWORD_LENGTH, `A senha deve ter no mínimo ${MIN_PASSWORD_LENGTH} caracteres.`)
      .max(MAX_PASSWORD_LENGTH, "Senha muito longa."),
    roles: z
      .array(roleSchema)
      .min(1, "Selecione pelo menos um perfil de acesso."),
    councilType: z.enum(COUNCIL_TYPES).optional(),
    councilNumber: z.string().trim().min(1).max(20).optional(),
    councilUf: z
      .string()
      .trim()
      .length(2, "UF do conselho deve ter 2 letras.")
      .transform((value) => value.toUpperCase())
      .optional(),
    rqe: z.string().trim().max(20).nullable().optional(),
    cboCode: z.string().trim().min(1).max(10).optional(),
    signatureTitle: z.string().trim().max(200).optional(),
    defaultRoomId: z.string().uuid("ID da sala padrão inválido.").nullable().optional(),
    specialtyIds: z.array(z.string().uuid("ID de especialidade inválido.")).optional(),
  })
  .superRefine((data, ctx) => {
    const normalizedIdentifier = data.identifier.trim().toLowerCase();
    if (normalizedIdentifier.includes("@")) {
      if (!EMAIL_VALIDATOR.safeParse(normalizedIdentifier).success) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["identifier"],
          message: "Informe um e-mail válido.",
        });
      }
    } else if (!USERNAME_PATTERN.test(normalizedIdentifier)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["identifier"],
        message: "O nome de usuário deve conter apenas letras, números, ponto, hífen ou sublinhado.",
      });
    }

    const requiresProfessional =
      data.roles.includes("DOCTOR") || data.roles.includes("PSYCHOLOGIST");

    if (requiresProfessional) {
      if (data.councilNumber === undefined || data.councilNumber.trim().length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["councilNumber"],
          message: "Informe o número do conselho profissional (CRM/CRP).",
        });
      }
    }
  });

export type CreateAdminUserInput = z.input<typeof createAdminUserSchema>;

export const updateAdminUserSchema = z
  .object({
    isActive: z.boolean().optional(),
    newPassword: z
      .string()
      .min(MIN_PASSWORD_LENGTH, `A nova senha deve ter no mínimo ${MIN_PASSWORD_LENGTH} caracteres.`)
      .max(MAX_PASSWORD_LENGTH, "Senha muito longa.")
      .optional(),
    fullName: z
      .string()
      .trim()
      .min(2, "Informe o nome completo.")
      .max(200, "Nome completo muito longo.")
      .optional(),
    roles: z
      .array(roleSchema)
      .min(1, "Selecione pelo menos um perfil de acesso.")
      .optional(),
    councilType: z.enum(COUNCIL_TYPES).optional(),
    councilNumber: z
      .string()
      .trim()
      .min(1, "Informe o número do conselho profissional.")
      .max(20, "Número do conselho muito longo.")
      .optional(),
    councilUf: z
      .string()
      .trim()
      .length(2, "UF do conselho deve ter 2 letras.")
      .transform((value) => value.toUpperCase())
      .optional(),
    rqe: z.string().trim().max(20).nullable().optional(),
    signatureTitle: z.string().trim().max(200).optional(),
    defaultRoomId: z.string().uuid("ID da sala padrão inválido.").nullable().optional(),
    specialtyIds: z.array(z.string().uuid("ID de especialidade inválido.")).optional(),
  })
  .refine(
    (value) =>
      value.isActive !== undefined ||
      value.newPassword !== undefined ||
      value.fullName !== undefined ||
      value.roles !== undefined ||
      value.councilType !== undefined ||
      value.councilNumber !== undefined ||
      value.councilUf !== undefined ||
      value.rqe !== undefined ||
      value.signatureTitle !== undefined ||
      value.defaultRoomId !== undefined ||
      value.specialtyIds !== undefined,
    { message: "Informe ao menos uma alteração para o usuário." },
  );

export type UpdateAdminUserInput = z.input<typeof updateAdminUserSchema>;

export interface AdminUserProfessionalSummary {
  readonly id: string;
  readonly councilType: CouncilType;
  readonly councilNumber: string;
  readonly councilUf: string;
  readonly rqe: string | null;
  readonly signatureTitle: string;
  readonly defaultRoomId: string | null;
  readonly specialtyIds: readonly string[];
}

export interface AdminUserSummary {
  readonly id: string;
  readonly email: string;
  readonly fullName: string;
  readonly isActive: boolean;
  readonly lastLoginAt: Date | null;
  readonly mfaEnabled: boolean;
  readonly roles: readonly Role[];
  readonly professional: AdminUserProfessionalSummary | null;
}

export class AdminUserConflictError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code: "USER_ALREADY_EXISTS" | "COUNCIL_ALREADY_EXISTS";
  public readonly userMessagePtBr: string;

  constructor(
    code: "USER_ALREADY_EXISTS" | "COUNCIL_ALREADY_EXISTS",
    message: string,
    userMessagePtBr: string,
  ) {
    super(message);
    this.name = "AdminUserConflictError";
    this.code = code;
    this.userMessagePtBr = userMessagePtBr;
  }
}

export class AdminUserNotFoundError extends Error {
  public readonly statusCode = 404 as const;
  public readonly code = "USER_NOT_FOUND" as const;
  public readonly targetUserId: string;
  public readonly userMessagePtBr = "Usuário não encontrado.";

  constructor(targetUserId: string) {
    super(`User ${targetUserId} not found`);
    this.name = "AdminUserNotFoundError";
    this.targetUserId = targetUserId;
  }
}

export class AdminUserValidationError extends Error {
  public readonly statusCode = 422 as const;
  public readonly code: string;
  public readonly userMessagePtBr: string;

  constructor(code: string, message: string, userMessagePtBr: string) {
    super(message);
    this.name = "AdminUserValidationError";
    this.code = code;
    this.userMessagePtBr = userMessagePtBr;
  }
}

export class AdminUserInUseError extends Error {
  public readonly statusCode = 409 as const;
  public readonly code = "USER_IN_USE" as const;
  public readonly targetUserId: string;
  public readonly userMessagePtBr =
    "Este usuário já possui histórico de atividades ou atendimentos vinculados e não pode ser excluído permanentemente por exigência legal. Utilize 'Desativar' para revogar o acesso.";

  constructor(targetUserId: string) {
    super(`User ${targetUserId} has linked records or audit history and cannot be deleted`);
    this.name = "AdminUserInUseError";
    this.targetUserId = targetUserId;
  }
}

function resolveActorRole(actor: AuthActor): string {
  return actor.activeRole ?? actor.roles[0] ?? "UNKNOWN";
}

function normalizeIdentifierToEmail(identifier: string): string {
  const normalized = identifier.trim().toLowerCase();
  if (normalized.includes("@")) {
    return normalized;
  }
  return `${normalized}@${DEFAULT_USER_EMAIL_DOMAIN}`;
}

function extractPgErrorInfo(
  error: unknown,
): { readonly code?: string; readonly constraint?: string } | null {
  if (typeof error !== "object" || error === null) {
    return null;
  }
  if ("code" in error && typeof error.code === "string") {
    const constraint =
      "constraint" in error && typeof error.constraint === "string"
        ? error.constraint
        : undefined;
    return constraint !== undefined
      ? { code: error.code, constraint }
      : { code: error.code };
  }
  if ("cause" in error) {
    return extractPgErrorInfo(error.cause);
  }
  return null;
}

const adminUserColumns = {
  id: users.id,
  email: users.email,
  fullName: users.fullName,
  isActive: users.isActive,
  lastLoginAt: users.lastLoginAt,
  mfaEnabled: users.mfaEnabled,
};

async function fetchAdminUserById(
  dbOrTx: DbOrTx,
  userId: string,
): Promise<AdminUserSummary | null> {
  const [userRow] = await dbOrTx
    .select(adminUserColumns)
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);

  if (userRow === undefined) {
    return null;
  }

  const [roleRows, professionalRows] = await Promise.all([
    dbOrTx
      .select({ role: userRoles.role })
      .from(userRoles)
      .where(eq(userRoles.userId, userId))
      .orderBy(asc(userRoles.role)),
    dbOrTx
      .select({
        id: professionals.id,
        councilType: professionals.councilType,
        councilNumber: professionals.councilNumber,
        councilUf: professionals.councilUf,
        rqeNumber: professionals.rqeNumber,
        signatureTitlePt: professionals.signatureTitlePt,
        defaultRoomId: professionals.defaultRoomId,
      })
      .from(professionals)
      .where(eq(professionals.userId, userId))
      .limit(1),
  ]);

  const prof = professionalRows[0];
  let professionalSummary: AdminUserProfessionalSummary | null = null;

  if (prof !== undefined) {
    const specRows = await dbOrTx
      .select({ specialtyId: professionalSpecialties.specialtyId })
      .from(professionalSpecialties)
      .where(eq(professionalSpecialties.professionalId, prof.id));

    professionalSummary = {
      id: prof.id,
      councilType: prof.councilType,
      councilNumber: prof.councilNumber,
      councilUf: prof.councilUf,
      rqe: prof.rqeNumber,
      signatureTitle: prof.signatureTitlePt,
      defaultRoomId: prof.defaultRoomId,
      specialtyIds: specRows.map((row) => row.specialtyId),
    };
  }

  return {
    id: userRow.id,
    email: userRow.email,
    fullName: userRow.fullName,
    isActive: userRow.isActive,
    lastLoginAt: userRow.lastLoginAt,
    mfaEnabled: userRow.mfaEnabled,
    roles: roleRows.map((row) => row.role),
    professional: professionalSummary,
  };
}

/**
 * Lists all clinic users with roles and optional professional registration.
 * Strictly `ADMIN`-only. Never exposes `passwordHash` or MFA secrets.
 */
export async function listAdminUsers(
  actor: AuthActor,
  db: AppDatabase = getDb(),
): Promise<readonly AdminUserSummary[]> {
  // Strictly ADMIN-only: `audit_logs:read` (without targetUserId) + `clinic_config:read`
  assertAuthorized(actor, "audit_logs", "read");
  assertAuthorized(actor, "clinic_config", "read");

  const [userRows, roleRows, professionalRows, profSpecRows] = await Promise.all([
    db
      .select(adminUserColumns)
      .from(users)
      .orderBy(asc(users.fullName), asc(users.email)),
    db
      .select({
        userId: userRoles.userId,
        role: userRoles.role,
      })
      .from(userRoles)
      .orderBy(asc(userRoles.role)),
    db
      .select({
        id: professionals.id,
        userId: professionals.userId,
        councilType: professionals.councilType,
        councilNumber: professionals.councilNumber,
        councilUf: professionals.councilUf,
        rqeNumber: professionals.rqeNumber,
        signatureTitlePt: professionals.signatureTitlePt,
        defaultRoomId: professionals.defaultRoomId,
      })
      .from(professionals),
    db
      .select({
        professionalId: professionalSpecialties.professionalId,
        specialtyId: professionalSpecialties.specialtyId,
      })
      .from(professionalSpecialties),
  ]);

  const rolesByUserId = new Map<string, Role[]>();
  for (const row of roleRows) {
    const existing = rolesByUserId.get(row.userId);
    if (existing !== undefined) {
      existing.push(row.role);
    } else {
      rolesByUserId.set(row.userId, [row.role]);
    }
  }

  const specialtiesByProfId = new Map<string, string[]>();
  for (const row of profSpecRows) {
    const existing = specialtiesByProfId.get(row.professionalId);
    if (existing !== undefined) {
      existing.push(row.specialtyId);
    } else {
      specialtiesByProfId.set(row.professionalId, [row.specialtyId]);
    }
  }

  const professionalByUserId = new Map<string, AdminUserProfessionalSummary>();
  for (const prof of professionalRows) {
    professionalByUserId.set(prof.userId, {
      id: prof.id,
      councilType: prof.councilType,
      councilNumber: prof.councilNumber,
      councilUf: prof.councilUf,
      rqe: prof.rqeNumber,
      signatureTitle: prof.signatureTitlePt,
      defaultRoomId: prof.defaultRoomId,
      specialtyIds: specialtiesByProfId.get(prof.id) ?? [],
    });
  }

  return userRows.map((userRow) => ({
    id: userRow.id,
    email: userRow.email,
    fullName: userRow.fullName,
    isActive: userRow.isActive,
    lastLoginAt: userRow.lastLoginAt,
    mfaEnabled: userRow.mfaEnabled,
    roles: rolesByUserId.get(userRow.id) ?? [],
    professional: professionalByUserId.get(userRow.id) ?? null,
  }));
}

/**
 * Creates a new user, assigns roles, optionally creates a `professionals` record
 * (and specialty links) when `DOCTOR` or `PSYCHOLOGIST` is assigned, and records
 * a fail-closed `USER_CREATED` audit event — all inside a single DB transaction.
 * Strictly `ADMIN`-only.
 */
export async function createAdminUser(
  actor: AuthActor,
  input: CreateAdminUserInput,
  clientMeta: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<AdminUserSummary> {
  try {
    assertAuthorized(actor, "clinic_config", "create");
  } catch (error: unknown) {
    if (error instanceof AuthorizationError) {
      await recordAuditEvent(db, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "ACCESS_DENIED",
        resourceType: "users",
        resourceId: null,
        patientId: null,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: { reason: "Denied user creation" },
      });
    }
    throw error;
  }

  const parsed = createAdminUserSchema.parse(input);
  const email = normalizeIdentifierToEmail(parsed.identifier);
  const uniqueRoles: Role[] = Array.from(new Set(parsed.roles));
  const passwordHash = await hashPassword(parsed.password);
  const needsProfessional =
    uniqueRoles.includes("DOCTOR") || uniqueRoles.includes("PSYCHOLOGIST");

  try {
    return await db.transaction(async (tx) => {
      const existingEmail = await tx
        .select({ id: users.id })
        .from(users)
        .where(sql`lower(${users.email}) = ${email}`)
        .limit(1);

      if (existingEmail.length > 0) {
        throw new AdminUserConflictError(
          "USER_ALREADY_EXISTS",
          `User email already exists: ${email}`,
          "Já existe um usuário cadastrado com este identificador ou e-mail.",
        );
      }

      const userId = generateUuidV7();
      await tx.insert(users).values({
        id: userId,
        email,
        passwordHash,
        mustChangePassword: true,
        fullName: parsed.fullName,
        isActive: true,
      });

      await tx.insert(userRoles).values(
        uniqueRoles.map((role) => ({
          id: generateUuidV7(),
          userId,
          role,
          grantedBy: actor.userId,
        })),
      );

      let createdProfessionalId: string | null = null;
      const uniqueSpecialtyIds = Array.from(new Set(parsed.specialtyIds ?? []));

      if (needsProfessional) {
        const councilType: CouncilType =
          parsed.councilType ??
          (uniqueRoles.includes("PSYCHOLOGIST") && !uniqueRoles.includes("DOCTOR")
            ? "CRP"
            : "CRM");
        const councilNumber = (parsed.councilNumber ?? "").trim();
        const councilUf = parsed.councilUf ?? "BA";
        const rqeNumber =
          parsed.rqe !== undefined && parsed.rqe !== null && parsed.rqe.trim().length > 0
            ? parsed.rqe.trim()
            : null;
        const cboCode =
          parsed.cboCode !== undefined && parsed.cboCode.trim().length > 0
            ? parsed.cboCode.trim()
            : councilType === "CRP"
              ? DEFAULT_CBO_PSYCHOLOGIST
              : DEFAULT_CBO_DOCTOR;
        const signatureTitlePt =
          parsed.signatureTitle !== undefined && parsed.signatureTitle.trim().length > 0
            ? parsed.signatureTitle.trim()
            : `${parsed.fullName} — ${councilType}-${councilUf} ${councilNumber}${
                rqeNumber !== null ? ` | RQE ${rqeNumber}` : ""
              }`;

        const professionalId = generateUuidV7();
        createdProfessionalId = professionalId;
        await tx.insert(professionals).values({
          id: professionalId,
          userId,
          councilType,
          councilNumber,
          councilUf,
          rqeNumber,
          cboCode,
          defaultRoomId: parsed.defaultRoomId ?? null,
          signatureTitlePt,
          isActive: true,
        });

        if (uniqueSpecialtyIds.length > 0) {
          await tx.insert(professionalSpecialties).values(
            uniqueSpecialtyIds.map((specialtyId, index) => ({
              professionalId,
              specialtyId,
              isPrimary: index === 0,
            })),
          );
        }
      }

      await recordAuditEvent(tx, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "USER_CREATED",
        resourceType: "users",
        resourceId: userId,
        patientId: null,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: {
          roles: uniqueRoles,
          hasProfessionalProfile: createdProfessionalId !== null,
          specialtyCount: uniqueSpecialtyIds.length,
        },
      });

      const created = await fetchAdminUserById(tx, userId);
      if (created === null) {
        throw new Error("Created user could not be loaded");
      }

      return created;
    });
  } catch (error: unknown) {
    if (error instanceof AdminUserConflictError) {
      throw error;
    }

    const pgInfo = extractPgErrorInfo(error);
    if (pgInfo?.code === "23505") {
      if (pgInfo.constraint === "uq_professionals_council") {
        throw new AdminUserConflictError(
          "COUNCIL_ALREADY_EXISTS",
          "Professional council registration already exists",
          "Já existe um profissional cadastrado com este número de conselho (CRM/CRP).",
        );
      }
      throw new AdminUserConflictError(
        "USER_ALREADY_EXISTS",
        `User email already exists: ${email}`,
        "Já existe um usuário cadastrado com este identificador ou e-mail.",
      );
    }

    if (pgInfo?.code === "23503") {
      throw new AdminUserValidationError(
        "INVALID_REFERENCE",
        "Referenced room or specialty does not exist",
        "Sala padrão ou especialidade informada não existe.",
      );
    }

    throw error;
  }
}

function formatDefaultSignatureTitle(
  fullName: string,
  councilType: CouncilType,
  councilUf: string,
  councilNumber: string,
  rqeNumber: string | null,
): string {
  return `${fullName} — ${councilType}-${councilUf} ${councilNumber}${
    rqeNumber !== null ? ` | RQE ${rqeNumber}` : ""
  }`;
}

/**
 * Updates a user's status, password, profile (`fullName`, `roles`), and
 * professional registration (`professionals`, `professional_specialties`)
 * atomically inside one transaction with fail-closed audit logging.
 * Revokes active sessions on deactivation or password reset.
 * Prevents an admin from deactivating themselves or removing their own ADMIN role (HTTP 422).
 * Strictly `ADMIN`-only.
 */
export async function updateAdminUser(
  actor: AuthActor,
  targetUserId: string,
  input: UpdateAdminUserInput,
  clientMeta: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<AdminUserSummary> {
  try {
    assertAuthorized(actor, "clinic_config", "update");
  } catch (error: unknown) {
    if (error instanceof AuthorizationError) {
      await recordAuditEvent(db, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "ACCESS_DENIED",
        resourceType: "users",
        resourceId: null,
        patientId: null,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: { reason: "Denied user update" },
      });
    }
    throw error;
  }

  const validTargetId = UUID_SCHEMA.parse(targetUserId);
  const parsed = updateAdminUserSchema.parse(input);

  if (parsed.isActive === false && validTargetId === actor.userId) {
    throw new AdminUserValidationError(
      "CANNOT_DEACTIVATE_SELF",
      "Admin user cannot deactivate their own account",
      "Não é possível desativar o próprio usuário administrador.",
    );
  }

  if (
    parsed.roles !== undefined &&
    validTargetId === actor.userId &&
    !parsed.roles.includes("ADMIN")
  ) {
    throw new AdminUserValidationError(
      "CANNOT_REMOVE_OWN_ADMIN_ROLE",
      "Admin user cannot remove their own ADMIN role",
      "Não é possível remover o próprio perfil de administrador.",
    );
  }

  const nextPasswordHash =
    parsed.newPassword !== undefined ? await hashPassword(parsed.newPassword) : undefined;

  const hasProfessionalEdits =
    parsed.councilType !== undefined ||
    parsed.councilNumber !== undefined ||
    parsed.councilUf !== undefined ||
    parsed.rqe !== undefined ||
    parsed.signatureTitle !== undefined ||
    parsed.defaultRoomId !== undefined ||
    parsed.specialtyIds !== undefined;

  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select({
          id: users.id,
          fullName: users.fullName,
          isActive: users.isActive,
        })
        .from(users)
        .where(eq(users.id, validTargetId))
        .limit(1);

      if (existing === undefined) {
        throw new AdminUserNotFoundError(validTargetId);
      }

      const [existingRoleRows, existingProfRows] = await Promise.all([
        tx
          .select({ role: userRoles.role })
          .from(userRoles)
          .where(eq(userRoles.userId, validTargetId)),
        tx
          .select({
            id: professionals.id,
            councilType: professionals.councilType,
            councilNumber: professionals.councilNumber,
            councilUf: professionals.councilUf,
            rqeNumber: professionals.rqeNumber,
            signatureTitlePt: professionals.signatureTitlePt,
            defaultRoomId: professionals.defaultRoomId,
            isActive: professionals.isActive,
          })
          .from(professionals)
          .where(eq(professionals.userId, validTargetId))
          .limit(1),
      ]);

      const now = new Date();
      const updateValues: {
        updatedAt: Date;
        isActive?: boolean;
        passwordHash?: string;
        mustChangePassword?: boolean;
        fullName?: string;
      } = {
        updatedAt: now,
      };

      if (parsed.isActive !== undefined) {
        updateValues.isActive = parsed.isActive;
      }
      if (nextPasswordHash !== undefined) {
        updateValues.passwordHash = nextPasswordHash;
        // An administrator who knows the new password must not keep it valid for someone else.
        updateValues.mustChangePassword = validTargetId !== actor.userId;
      }
      if (parsed.fullName !== undefined) {
        updateValues.fullName = parsed.fullName;
      }

      await tx.update(users).set(updateValues).where(eq(users.id, validTargetId));

      const existingRoles = existingRoleRows.map((row) => row.role);
      const effectiveRoles: Role[] =
        parsed.roles !== undefined ? Array.from(new Set(parsed.roles)) : existingRoles;

      if (parsed.roles !== undefined) {
        const rolesToRemove = existingRoles.filter(
          (role) => !effectiveRoles.includes(role),
        );
        const rolesToAdd = effectiveRoles.filter(
          (role) => !existingRoles.includes(role),
        );

        if (rolesToRemove.length > 0) {
          await tx
            .delete(userRoles)
            .where(
              and(
                eq(userRoles.userId, validTargetId),
                inArray(userRoles.role, rolesToRemove),
              ),
            );
        }

        if (rolesToAdd.length > 0) {
          await tx.insert(userRoles).values(
            rolesToAdd.map((role) => ({
              id: generateUuidV7(),
              userId: validTargetId,
              role,
              grantedBy: actor.userId,
            })),
          );
        }
      }

      const effectiveFullName = parsed.fullName ?? existing.fullName;
      const existingProf = existingProfRows[0];
      const requiresProfessional =
        effectiveRoles.includes("DOCTOR") || effectiveRoles.includes("PSYCHOLOGIST");

      if (existingProf !== undefined) {
        if (hasProfessionalEdits || parsed.isActive !== undefined) {
          const nextCouncilType: CouncilType =
            parsed.councilType ?? existingProf.councilType;
          const nextCouncilNumber =
            parsed.councilNumber ?? existingProf.councilNumber;
          const nextCouncilUf = parsed.councilUf ?? existingProf.councilUf;
          const nextRqeNumber =
            parsed.rqe !== undefined
              ? parsed.rqe !== null && parsed.rqe.trim().length > 0
                ? parsed.rqe.trim()
                : null
              : existingProf.rqeNumber;
          const nextDefaultRoomId =
            parsed.defaultRoomId !== undefined
              ? parsed.defaultRoomId
              : existingProf.defaultRoomId;
          const nextSignatureTitlePt =
            parsed.signatureTitle !== undefined
              ? parsed.signatureTitle.length > 0
                ? parsed.signatureTitle
                : formatDefaultSignatureTitle(
                    effectiveFullName,
                    nextCouncilType,
                    nextCouncilUf,
                    nextCouncilNumber,
                    nextRqeNumber,
                  )
              : existingProf.signatureTitlePt;

          await tx
            .update(professionals)
            .set({
              councilType: nextCouncilType,
              councilNumber: nextCouncilNumber,
              councilUf: nextCouncilUf,
              rqeNumber: nextRqeNumber,
              defaultRoomId: nextDefaultRoomId,
              signatureTitlePt: nextSignatureTitlePt,
              isActive: parsed.isActive ?? existingProf.isActive,
              updatedAt: now,
            })
            .where(eq(professionals.id, existingProf.id));
        }

        if (parsed.specialtyIds !== undefined) {
          const uniqueSpecialtyIds = Array.from(new Set(parsed.specialtyIds));
          await tx
            .delete(professionalSpecialties)
            .where(eq(professionalSpecialties.professionalId, existingProf.id));

          if (uniqueSpecialtyIds.length > 0) {
            await tx.insert(professionalSpecialties).values(
              uniqueSpecialtyIds.map((specialtyId, index) => ({
                professionalId: existingProf.id,
                specialtyId,
                isPrimary: index === 0,
              })),
            );
          }
        }
      } else if (requiresProfessional || hasProfessionalEdits) {
        if (
          parsed.councilNumber === undefined ||
          parsed.councilNumber.trim().length === 0
        ) {
          throw new AdminUserValidationError(
            "COUNCIL_NUMBER_REQUIRED",
            "Council number is required to create a professional profile",
            "Informe o número do conselho profissional (CRM/CRP) para o perfil profissional.",
          );
        }

        const councilType: CouncilType =
          parsed.councilType ??
          (effectiveRoles.includes("PSYCHOLOGIST") && !effectiveRoles.includes("DOCTOR")
            ? "CRP"
            : "CRM");
        const councilNumber = parsed.councilNumber.trim();
        const councilUf = parsed.councilUf ?? "BA";
        const rqeNumber =
          parsed.rqe !== undefined && parsed.rqe !== null && parsed.rqe.trim().length > 0
            ? parsed.rqe.trim()
            : null;
        const cboCode =
          councilType === "CRP" ? DEFAULT_CBO_PSYCHOLOGIST : DEFAULT_CBO_DOCTOR;
        const signatureTitlePt =
          parsed.signatureTitle !== undefined && parsed.signatureTitle.length > 0
            ? parsed.signatureTitle
            : formatDefaultSignatureTitle(
                effectiveFullName,
                councilType,
                councilUf,
                councilNumber,
                rqeNumber,
              );

        const professionalId = generateUuidV7();
        await tx.insert(professionals).values({
          id: professionalId,
          userId: validTargetId,
          councilType,
          councilNumber,
          councilUf,
          rqeNumber,
          cboCode,
          defaultRoomId: parsed.defaultRoomId ?? null,
          signatureTitlePt,
          isActive: parsed.isActive ?? existing.isActive,
        });

        if (parsed.specialtyIds !== undefined) {
          const uniqueSpecialtyIds = Array.from(new Set(parsed.specialtyIds));
          if (uniqueSpecialtyIds.length > 0) {
            await tx.insert(professionalSpecialties).values(
              uniqueSpecialtyIds.map((specialtyId, index) => ({
                professionalId,
                specialtyId,
                isPrimary: index === 0,
              })),
            );
          }
        }
      }

      const shouldRevokeSessions =
        parsed.isActive === false || nextPasswordHash !== undefined;
      let revokedSessionsCount = 0;

      if (shouldRevokeSessions) {
        const revokedRows = await tx
          .update(sessions)
          .set({ revokedAt: now })
          .where(and(eq(sessions.userId, validTargetId), isNull(sessions.revokedAt)))
          .returning({ id: sessions.id });
        revokedSessionsCount = revokedRows.length;
      }

      const updatedFields: string[] = [];
      if (parsed.isActive !== undefined) updatedFields.push("isActive");
      if (parsed.fullName !== undefined) updatedFields.push("fullName");
      if (parsed.roles !== undefined) updatedFields.push("roles");
      if (parsed.councilType !== undefined) updatedFields.push("councilType");
      if (parsed.councilNumber !== undefined) updatedFields.push("councilNumber");
      if (parsed.councilUf !== undefined) updatedFields.push("councilUf");
      if (parsed.rqe !== undefined) updatedFields.push("rqe");
      if (parsed.signatureTitle !== undefined) updatedFields.push("signatureTitle");
      if (parsed.defaultRoomId !== undefined) updatedFields.push("defaultRoomId");
      if (parsed.specialtyIds !== undefined) updatedFields.push("specialtyIds");

      if (updatedFields.length > 0) {
        const auditMetadata: Record<string, unknown> = {
          updatedFields,
          roles: effectiveRoles,
        };
        if (parsed.isActive !== undefined) {
          auditMetadata.previousIsActive = existing.isActive;
          auditMetadata.isActive = parsed.isActive;
          auditMetadata.revokedSessionsCount = revokedSessionsCount;
        }
        if (parsed.specialtyIds !== undefined) {
          auditMetadata.specialtyCount = new Set(parsed.specialtyIds).size;
        }

        await recordAuditEvent(tx, {
          actorId: actor.userId,
          actorRole: resolveActorRole(actor),
          action: "USER_UPDATED",
          resourceType: "users",
          resourceId: validTargetId,
          patientId: null,
          ipAddress: clientMeta.ipAddress,
          userAgent: clientMeta.userAgent,
          metadata: auditMetadata,
        });
      }

      if (nextPasswordHash !== undefined) {
        await recordAuditEvent(tx, {
          actorId: actor.userId,
          actorRole: resolveActorRole(actor),
          action: "USER_PASSWORD_RESET",
          resourceType: "users",
          resourceId: validTargetId,
          patientId: null,
          ipAddress: clientMeta.ipAddress,
          userAgent: clientMeta.userAgent,
          metadata: {
            revokedSessionsCount,
          },
        });
      }

      const updated = await fetchAdminUserById(tx, validTargetId);
      if (updated === null) {
        throw new AdminUserNotFoundError(validTargetId);
      }

      return updated;
    });
  } catch (error: unknown) {
    if (
      error instanceof AdminUserConflictError ||
      error instanceof AdminUserNotFoundError ||
      error instanceof AdminUserValidationError
    ) {
      throw error;
    }

    const pgInfo = extractPgErrorInfo(error);
    if (pgInfo?.code === "23505") {
      if (pgInfo.constraint === "uq_professionals_council") {
        throw new AdminUserConflictError(
          "COUNCIL_ALREADY_EXISTS",
          "Professional council registration already exists",
          "Já existe um profissional cadastrado com este número de conselho (CRM/CRP).",
        );
      }
      throw new AdminUserConflictError(
        "USER_ALREADY_EXISTS",
        "Duplicate unique constraint when updating user",
        "Já existe um registro cadastrado com estes dados.",
      );
    }

    if (pgInfo?.code === "23503") {
      throw new AdminUserValidationError(
        "INVALID_REFERENCE",
        "Referenced room or specialty does not exist",
        "Sala padrão ou especialidade informada não existe.",
      );
    }

    throw error;
  }
}

export interface DeletedAdminUser {
  readonly id: string;
  readonly email: string;
}

/**
 * Safely deletes an unused user account inside a transaction with fail-closed
 * `USER_DELETED` audit logging. Blocks self-deletion (422) and converts any
 * PostgreSQL FK violation (23503 — audit history, appointments, encounters,
 * clinical/psychology records, documents, payments, etc.) into `409 AdminUserInUseError`.
 * Strictly `ADMIN`-only.
 */
export async function deleteAdminUser(
  actor: AuthActor,
  targetUserId: string,
  clientMeta: RequestClientMetadata,
  db: AppDatabase = getDb(),
): Promise<DeletedAdminUser> {
  try {
    assertAuthorized(actor, "clinic_config", "delete");
  } catch (error: unknown) {
    if (error instanceof AuthorizationError) {
      await recordAuditEvent(db, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "ACCESS_DENIED",
        resourceType: "users",
        resourceId: null,
        patientId: null,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: { reason: "Denied user deletion" },
      });
    }
    throw error;
  }

  const validTargetId = UUID_SCHEMA.parse(targetUserId);

  if (validTargetId === actor.userId) {
    throw new AdminUserValidationError(
      "CANNOT_DELETE_SELF",
      "Admin user cannot delete their own account",
      "Não é possível excluir o próprio usuário administrador.",
    );
  }

  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select({
          id: users.id,
          email: users.email,
        })
        .from(users)
        .where(eq(users.id, validTargetId))
        .limit(1);

      if (existing === undefined) {
        throw new AdminUserNotFoundError(validTargetId);
      }

      await tx.delete(sessions).where(eq(sessions.userId, validTargetId));
      await tx.delete(userRoles).where(eq(userRoles.userId, validTargetId));

      const [existingProf] = await tx
        .select({ id: professionals.id })
        .from(professionals)
        .where(eq(professionals.userId, validTargetId))
        .limit(1);

      if (existingProf !== undefined) {
        await tx
          .delete(professionalSpecialties)
          .where(eq(professionalSpecialties.professionalId, existingProf.id));
        await tx
          .delete(professionalSchedules)
          .where(eq(professionalSchedules.professionalId, existingProf.id));
        await tx.delete(professionals).where(eq(professionals.id, existingProf.id));
      }

      await tx.delete(users).where(eq(users.id, validTargetId));

      await recordAuditEvent(tx, {
        actorId: actor.userId,
        actorRole: resolveActorRole(actor),
        action: "USER_DELETED",
        resourceType: "users",
        resourceId: validTargetId,
        patientId: null,
        ipAddress: clientMeta.ipAddress,
        userAgent: clientMeta.userAgent,
        metadata: {
          hadProfessionalProfile: existingProf !== undefined,
        },
      });

      return {
        id: existing.id,
        email: existing.email,
      };
    });
  } catch (error: unknown) {
    if (
      error instanceof AdminUserNotFoundError ||
      error instanceof AdminUserValidationError ||
      error instanceof AdminUserInUseError
    ) {
      throw error;
    }

    const pgInfo = extractPgErrorInfo(error);
    if (pgInfo?.code === "23503") {
      throw new AdminUserInUseError(validTargetId);
    }

    throw error;
  }
}
