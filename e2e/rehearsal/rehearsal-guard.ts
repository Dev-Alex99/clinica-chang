import { z } from "zod";
import { REHEARSAL_CLINIC_NAME } from "../../src/lib/platform/rehearsal-clinic-profile";
import type { RehearsalRole } from "../../src/lib/platform/rehearsal-clinic-profile";

const meSchema = z.object({
  actor: z.object({ roles: z.array(z.string()) }),
  clinic: z.object({
    id: z.string().uuid(),
    displayName: z.string(),
    canSwitchClinic: z.boolean(),
  }),
});

/**
 * The guard of the whole rehearsal, on the body of `GET /api/auth/me`: the signed-in session must
 * be in the clinic named exactly {@link REHEARSAL_CLINIC_NAME}, the account must belong to no
 * other clinic, and it must hold the expected role. Anything else throws, so the run stops before
 * it writes a thing. Returns the clinic id the writes then carry.
 */
export function assertRehearsalSession(body: unknown, role: RehearsalRole): string {
  const me = meSchema.parse(body);
  if (me.clinic.displayName !== REHEARSAL_CLINIC_NAME || me.clinic.canSwitchClinic) {
    throw new Error(
      `Refusing to rehearse: the ${role} session is not in "${REHEARSAL_CLINIC_NAME}" alone.`,
    );
  }
  if (!me.actor.roles.includes(role)) {
    throw new Error(`Refusing to rehearse: the ${role} account does not hold ${role}.`);
  }
  return me.clinic.id;
}
