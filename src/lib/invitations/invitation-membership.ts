import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { professionals, userRoles, users } from "@/db/schema";
import { COUNCIL_TYPES } from "@/db/schema/enums";
import type { TenantTx } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import {
  assertReferencesInClinic,
  defaultCboCode,
  defaultCouncilType,
  formatDefaultSignatureTitle,
  normalizeRqe,
  saveProfessionalProfile,
} from "@/lib/admin/admin-user-professional";
import { AdminUserConflictError } from "@/lib/admin/admin-user-schemas";
import type { createAdminUserSchema } from "@/lib/admin/admin-user-schemas";
import { roleSchema } from "@/lib/auth/roles";
import type { Role } from "@/lib/auth/roles";

/**
 * What an accepted invitation grants in its clinic: the roles and, for a doctor or psychologist,
 * the professional profile. Stored as `clinic_invitations.membership` (JSONB, versioned).
 */
export const invitationMembershipSchema = z.object({
  schemaVersion: z.literal(1),
  roles: z.array(roleSchema).min(1),
  professional: z
    .object({
      councilType: z.enum(COUNCIL_TYPES),
      councilNumber: z.string().min(1).max(20),
      councilUf: z.string().length(2),
      rqeNumber: z.string().max(20).nullable(),
      cboCode: z.string().min(1).max(10),
      defaultRoomId: z.string().uuid().nullable(),
      /** `null`: built from the account's own name when the invitation is accepted. */
      signatureTitle: z.string().max(200).nullable(),
      specialtyIds: z.array(z.string().uuid()),
    })
    .nullable(),
});

export type InvitationMembership = z.infer<typeof invitationMembershipSchema>;

type ParsedMemberInput = z.output<typeof createAdminUserSchema>;

/** The membership an "Adicionar membro" form asks for, normalised. */
export function membershipFromInput(input: ParsedMemberInput): InvitationMembership {
  const roles: Role[] = Array.from(new Set(input.roles));
  const needsProfessional = roles.includes("DOCTOR") || roles.includes("PSYCHOLOGIST");
  if (!needsProfessional) {
    return { schemaVersion: 1, roles, professional: null };
  }
  const councilType = input.councilType ?? defaultCouncilType(roles);
  const signatureTitle = input.signatureTitle?.trim() ?? "";
  return invitationMembershipSchema.parse({
    schemaVersion: 1,
    roles,
    professional: {
      councilType,
      councilNumber: (input.councilNumber ?? "").trim(),
      councilUf: (input.councilUf ?? "BA").toUpperCase(),
      rqeNumber: normalizeRqe(input.rqe),
      cboCode: input.cboCode?.trim() || defaultCboCode(councilType),
      defaultRoomId: input.defaultRoomId ?? null,
      signatureTitle: signatureTitle.length > 0 ? signatureTitle : null,
      specialtyIds: Array.from(new Set(input.specialtyIds ?? [])),
    },
  });
}

/**
 * Checks, in the clinic of `tx`, what can be checked before anyone accepts: the room and
 * specialties belong to the clinic and no other professional there has the same council number.
 */
export async function assertMembershipGrantable(
  tx: TenantTx,
  membership: InvitationMembership,
): Promise<void> {
  const professional = membership.professional;
  if (professional === null) {
    return;
  }
  await assertReferencesInClinic(tx, {
    defaultRoomId: professional.defaultRoomId,
    specialtyIds: professional.specialtyIds,
  });
  const [sameCouncil] = await tx
    .select({ id: professionals.id })
    .from(professionals)
    .where(
      and(
        eq(professionals.clinicId, tx.__tenant),
        eq(professionals.councilType, professional.councilType),
        eq(professionals.councilNumber, professional.councilNumber),
        eq(professionals.councilUf, professional.councilUf),
      ),
    )
    .limit(1);
  if (sameCouncil !== undefined) {
    throw new AdminUserConflictError(
      "COUNCIL_ALREADY_EXISTS",
      "Professional council registration already exists in the clinic",
      "Já existe um profissional cadastrado com este número de conselho (CRM/CRP).",
    );
  }
}

/**
 * Makes `userId` a member of the clinic of `tx` with what the invitation grants. `grantedBy` is
 * `null` for an invitation of the platform operator.
 */
export async function grantMembership(
  tx: TenantTx,
  userId: string,
  membership: InvitationMembership,
  grantedBy: string | null,
): Promise<void> {
  await tx
    .insert(userRoles)
    .values(membership.roles.map((role) => ({ id: generateUuidV7(), userId, role, grantedBy })));

  const professional = membership.professional;
  if (professional === null) {
    return;
  }
  await assertReferencesInClinic(tx, {
    defaultRoomId: professional.defaultRoomId,
    specialtyIds: professional.specialtyIds,
  });
  const [account] = await tx
    .select({ fullName: users.fullName })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  const fullName = account?.fullName ?? "";
  await saveProfessionalProfile(tx, {
    userId,
    councilType: professional.councilType,
    councilNumber: professional.councilNumber,
    councilUf: professional.councilUf,
    rqeNumber: professional.rqeNumber,
    cboCode: professional.cboCode,
    defaultRoomId: professional.defaultRoomId,
    signatureTitlePt:
      professional.signatureTitle ??
      formatDefaultSignatureTitle(
        fullName,
        professional.councilType,
        professional.councilUf,
        professional.councilNumber,
        professional.rqeNumber,
      ),
    isActive: true,
    specialtyIds: professional.specialtyIds,
  });
}
