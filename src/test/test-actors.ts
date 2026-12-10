import type { AuthActor } from "@/lib/auth/roles";

/** A physician with an active CRM, acting through the professional profile of one clinic. */
export function doctorActor(fixture: { readonly userId: string; readonly professionalId: string }): AuthActor {
  return {
    userId: fixture.userId,
    roles: ["DOCTOR"],
    activeRole: "DOCTOR",
    isActive: true,
    professionalId: fixture.professionalId,
    councilType: "CRM",
    councilNumber: "123456",
    councilActive: true,
  };
}

/** Reception staff: no professional profile. */
export function secretaryActor(userId: string): AuthActor {
  return {
    userId,
    roles: ["SECRETARY"],
    activeRole: "SECRETARY",
    isActive: true,
    professionalId: null,
    councilType: null,
    councilNumber: null,
  };
}
