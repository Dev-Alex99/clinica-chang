import type { AuthActor } from "@/lib/auth/roles";

/** A physician with an active CRM, acting through the professional profile of one clinic. */
export function doctorActor(fixture: {
  readonly userId: string;
  readonly professionalId: string;
}): AuthActor {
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

/** A psychologist with an active CRP, acting through the professional profile of one clinic. */
export function psychologistActor(fixture: {
  readonly userId: string;
  readonly professionalId: string;
}): AuthActor {
  return {
    userId: fixture.userId,
    roles: ["PSYCHOLOGIST"],
    activeRole: "PSYCHOLOGIST",
    isActive: true,
    professionalId: fixture.professionalId,
    councilType: "CRP",
    councilNumber: "06/123456",
    councilActive: true,
  };
}

/** Clinic administration without a professional profile. */
export function adminActor(userId: string): AuthActor {
  return { ...secretaryActor(userId), roles: ["ADMIN"], activeRole: "ADMIN" };
}

/** An administrator who also practises with an active CRM. */
export function adminDoctorActor(fixture: {
  readonly userId: string;
  readonly professionalId: string;
}): AuthActor {
  return { ...doctorActor(fixture), roles: ["ADMIN", "DOCTOR"], activeRole: "DOCTOR" };
}
