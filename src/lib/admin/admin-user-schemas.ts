import { z } from "zod";
import { COUNCIL_TYPES } from "@/db/schema/enums";
import type { CouncilType } from "@/db/schema/enums";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "@/lib/auth/password-policy";
import { roleSchema } from "@/lib/auth/roles";
import type { Role } from "@/lib/auth/roles";

export const DEFAULT_USER_EMAIL_DOMAIN = "clinicachang.cloud";

const USERNAME_PATTERN = /^[a-z0-9._-]+$/i;
const EMAIL_VALIDATOR = z.string().email();
export const adminUserIdSchema = z.string().uuid("ID de usuário inválido.");

export const DEFAULT_CBO_DOCTOR = "225125";
export const DEFAULT_CBO_PSYCHOLOGIST = "251510";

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

/** Result of adding a member: a new account, or an existing one linked to the clinic as it was. */
export interface CreatedAdminUser {
  readonly user: AdminUserSummary;
  /** `true` when the email already had an account: its name and password were left untouched. */
  readonly linkedExistingAccount: boolean;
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
