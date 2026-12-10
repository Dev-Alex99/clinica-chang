import { z } from "zod";

/**
 * Answer of "Adicionar membro" (POST /api/v1/admin/users): the same whether or not the email
 * already had an account (spec 02, ticket 14), so it never names anyone.
 */
export const memberInvitationResponseSchema = z.object({
  message: z.string(),
  invitation: z.object({
    email: z.string(),
    code: z.string(),
    expiresAt: z.string(),
  }),
});

const EXPIRY_FORMAT = new Intl.DateTimeFormat("pt-BR", {
  timeZone: "America/Bahia",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
});

/** The admin's confirmation, with the code to hand to the professional and when it expires. */
export function memberInvitationMessage(json: unknown): string {
  const { message, invitation } = memberInvitationResponseSchema.parse(json);
  const expiresAt = EXPIRY_FORMAT.format(new Date(invitation.expiresAt));
  return (
    `${message} Código para ${invitation.email}: ${invitation.code} (válido até ${expiresAt}, uso único). ` +
    'A pessoa entra com a própria conta e informa o código em "Convites".'
  );
}
