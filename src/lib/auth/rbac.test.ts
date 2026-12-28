import { describe, expect, it } from "vitest";
import {
  AuthorizationError,
  assertAuthorized,
  assertPsychologyRecordAccess,
  canAccessPsychologyRecord,
  canAccessResource,
} from "./rbac";
import {
  ROLES,
  authActorSchema,
  hasActiveCouncil,
  hasAnyRole,
  hasRole,
  type AuthActor,
} from "./roles";

const secretaryActor: AuthActor = {
  userId: "user-sec-1",
  roles: ["SECRETARY"],
  professionalId: null,
  councilType: null,
  councilNumber: null,
};

const doctorActor: AuthActor = {
  userId: "user-doc-1",
  roles: ["DOCTOR"],
  professionalId: "prof-doc-1",
  councilType: "CRM",
  councilNumber: "CRM-BA 12345",
};

const otherDoctorActor: AuthActor = {
  userId: "user-doc-2",
  roles: ["DOCTOR"],
  professionalId: "prof-doc-2",
  councilType: "CRM",
  councilNumber: "CRM-BA 67890",
};

const psychologistActor: AuthActor = {
  userId: "user-psy-1",
  roles: ["PSYCHOLOGIST"],
  professionalId: "prof-psy-1",
  councilType: "CRP",
  councilNumber: "CRP-03/11111",
};

const otherPsychologistActor: AuthActor = {
  userId: "user-psy-2",
  roles: ["PSYCHOLOGIST"],
  professionalId: "prof-psy-2",
  councilType: "CRP",
  councilNumber: "CRP-03/22222",
};

const adminOnlyActor: AuthActor = {
  userId: "user-admin-1",
  roles: ["ADMIN"],
  professionalId: null,
  councilType: null,
  councilNumber: null,
};

const dualAdminDoctorActor: AuthActor = {
  userId: "user-owner-1",
  roles: ["ADMIN", "DOCTOR"],
  activeRole: "DOCTOR",
  professionalId: "prof-owner-1",
  councilType: "CRM",
  councilNumber: "CRM-BA 99999",
};

const inactiveDoctorActor: AuthActor = {
  ...doctorActor,
  userId: "user-doc-inactive",
  isActive: false,
};

const psychologistWithoutCrp: AuthActor = {
  userId: "user-psy-no-crp",
  roles: ["PSYCHOLOGIST"],
  professionalId: "prof-psy-no-crp",
  councilType: null,
  councilNumber: null,
};

const psychologistWithCrmInsteadOfCrp: AuthActor = {
  userId: "user-psy-wrong-council",
  roles: ["PSYCHOLOGIST"],
  professionalId: "prof-psy-wrong",
  councilType: "CRM",
  councilNumber: "CRM-BA 54321",
};

const psychologistWithInactiveCrp: AuthActor = {
  ...psychologistActor,
  userId: "user-psy-inactive-crp",
  councilActive: false,
};

describe("Roles & AuthActor helpers", () => {
  it("exposes all four canonical roles", () => {
    expect(ROLES).toEqual(["SECRETARY", "DOCTOR", "PSYCHOLOGIST", "ADMIN"]);
  });

  it("validates AuthActor payloads with Zod", () => {
    expect(authActorSchema.safeParse(dualAdminDoctorActor).success).toBe(true);
    expect(
      authActorSchema.safeParse({
        ...secretaryActor,
        roles: [],
      }).success,
    ).toBe(false);
  });

  it("evaluates hasRole, hasAnyRole, and hasActiveCouncil accurately", () => {
    expect(hasRole(dualAdminDoctorActor, "ADMIN")).toBe(true);
    expect(hasRole(dualAdminDoctorActor, "DOCTOR")).toBe(true);
    expect(hasRole(dualAdminDoctorActor, "PSYCHOLOGIST")).toBe(false);
    expect(hasAnyRole(secretaryActor, ["ADMIN", "SECRETARY"])).toBe(true);
    expect(hasRole(inactiveDoctorActor, "DOCTOR")).toBe(false);
    expect(hasActiveCouncil(doctorActor, "CRM")).toBe(true);
    expect(hasActiveCouncil(doctorActor, "CRP")).toBe(false);
    expect(hasActiveCouncil(psychologistActor, "CRP")).toBe(true);
    expect(hasActiveCouncil(psychologistWithInactiveCrp, "CRP")).toBe(false);
  });
});

describe("RBAC Policy Engine — CFP/CRP Strict Psychology Isolation", () => {
  it("allows ONLY the owning PSYCHOLOGIST with active CRP to access psychology records", () => {
    expect(canAccessPsychologyRecord(psychologistActor, "prof-psy-1")).toBe(true);
    expect(
      canAccessResource(psychologistActor, "psychology_records", "read", {
        recordOwnerProfessionalId: "prof-psy-1",
      }),
    ).toBe(true);
    expect(
      canAccessResource(psychologistActor, "psychology_records", "update", {
        recordOwnerProfessionalId: "prof-psy-1",
        recordStatus: "DRAFT",
      }),
    ).toBe(true);
    expect(
      canAccessResource(psychologistActor, "psychology_records", "sign", {
        recordOwnerProfessionalId: "prof-psy-1",
        recordStatus: "DRAFT",
      }),
    ).toBe(true);
    expect(canAccessResource(psychologistActor, "psychology_records", "create")).toBe(true);
  });

  it("explicitly denies ADMIN, SECRETARY, DOCTOR, and dual-role ADMIN + DOCTOR from psychology records", () => {
    const forbiddenActors: readonly AuthActor[] = [
      adminOnlyActor,
      secretaryActor,
      doctorActor,
      dualAdminDoctorActor,
    ];

    for (const actor of forbiddenActors) {
      expect(canAccessPsychologyRecord(actor, "prof-psy-1")).toBe(false);
      expect(
        canAccessPsychologyRecord(actor, actor.professionalId, {
          authorizedTransferToProfessionalId: actor.professionalId,
        }),
      ).toBe(false);

      for (const action of ["create", "read", "update", "delete", "sign", "export"] as const) {
        expect(
          canAccessResource(actor, "psychology_records", action, {
            recordOwnerProfessionalId: "prof-psy-1",
          }),
        ).toBe(false);
        expect(
          canAccessResource(actor, "psychology_documents", action, {
            recordOwnerProfessionalId: "prof-psy-1",
          }),
        ).toBe(false);
      }
    }
  });

  it("denies another PSYCHOLOGIST unless explicit authorized care transfer exists", () => {
    expect(canAccessPsychologyRecord(otherPsychologistActor, "prof-psy-1")).toBe(false);
    expect(
      canAccessResource(otherPsychologistActor, "psychology_records", "read", {
        recordOwnerProfessionalId: "prof-psy-1",
      }),
    ).toBe(false);

    // Authorized Transferência de Cuidado grants read/export access to recipient psychologist
    expect(
      canAccessPsychologyRecord(otherPsychologistActor, "prof-psy-1", {
        authorizedTransferToProfessionalId: "prof-psy-2",
      }),
    ).toBe(true);
    expect(
      canAccessResource(otherPsychologistActor, "psychology_records", "read", {
        recordOwnerProfessionalId: "prof-psy-1",
        authorizedTransferToProfessionalId: "prof-psy-2",
      }),
    ).toBe(true);

    // Even with transfer, recipient cannot mutate the original psychologist's draft/signed note
    expect(
      canAccessResource(otherPsychologistActor, "psychology_records", "update", {
        recordOwnerProfessionalId: "prof-psy-1",
        authorizedTransferToProfessionalId: "prof-psy-2",
        recordStatus: "DRAFT",
      }),
    ).toBe(false);
  });

  it("denies PSYCHOLOGIST without active CRP or with missing owner ID", () => {
    expect(canAccessPsychologyRecord(psychologistWithoutCrp, "prof-psy-no-crp")).toBe(false);
    expect(canAccessPsychologyRecord(psychologistWithCrmInsteadOfCrp, "prof-psy-wrong")).toBe(
      false,
    );
    expect(canAccessPsychologyRecord(psychologistWithInactiveCrp, "prof-psy-1")).toBe(false);
    expect(canAccessPsychologyRecord(psychologistActor, null)).toBe(false);
    expect(canAccessPsychologyRecord(psychologistActor, "")).toBe(false);
  });

  it("throws typed AuthorizationError (403) via assertPsychologyRecordAccess", () => {
    expect(() => assertPsychologyRecordAccess(dualAdminDoctorActor, "prof-psy-1")).toThrow(
      AuthorizationError,
    );

    try {
      assertPsychologyRecordAccess(adminOnlyActor, "prof-psy-1");
    } catch (error) {
      expect(error).toBeInstanceOf(AuthorizationError);
      if (error instanceof AuthorizationError) {
        expect(error.statusCode).toBe(403);
        expect(error.code).toBe("FORBIDDEN");
        expect(error.resource).toBe("psychology_records");
        expect(error.actorId).toBe(adminOnlyActor.userId);
      }
    }
  });
});

describe("RBAC Policy Engine — Role Matrix & Immutability", () => {
  it("enforces ADMIN clinical barrier: operational config & audit_logs only, never clinical/psychology records", () => {
    expect(canAccessResource(adminOnlyActor, "clinic_config", "create")).toBe(true);
    expect(canAccessResource(adminOnlyActor, "clinic_config", "update")).toBe(true);
    expect(canAccessResource(adminOnlyActor, "clinic_config", "delete")).toBe(true);
    expect(canAccessResource(adminOnlyActor, "audit_logs", "read")).toBe(true);
    expect(canAccessResource(adminOnlyActor, "audit_logs", "export")).toBe(true);
    expect(canAccessResource(adminOnlyActor, "patients", "read")).toBe(true);
    expect(canAccessResource(adminOnlyActor, "encounters", "read")).toBe(true);

    // Audit logs are strictly append-only (nobody can update or delete)
    expect(canAccessResource(adminOnlyActor, "audit_logs", "update")).toBe(false);
    expect(canAccessResource(adminOnlyActor, "audit_logs", "delete")).toBe(false);

    // Clinical barrier
    expect(canAccessResource(adminOnlyActor, "clinical_records", "read")).toBe(false);
    expect(canAccessResource(adminOnlyActor, "clinical_records", "create")).toBe(false);
    expect(canAccessResource(adminOnlyActor, "clinical_records", "update")).toBe(false);
    expect(canAccessResource(adminOnlyActor, "ultrasound_reports", "read")).toBe(false);
    expect(canAccessResource(adminOnlyActor, "medical_documents", "read")).toBe(false);
    expect(canAccessResource(adminOnlyActor, "clinical_alerts", "read")).toBe(false);
    expect(canAccessResource(adminOnlyActor, "pre_triage", "read")).toBe(false);
  });

  it("enforces SECRETARY permissions: patients, appointments, encounters, released PDFs; zero clinical read/write", () => {
    expect(canAccessResource(secretaryActor, "patients", "create")).toBe(true);
    expect(canAccessResource(secretaryActor, "patients", "read")).toBe(true);
    expect(canAccessResource(secretaryActor, "patients", "update")).toBe(true);
    expect(canAccessResource(secretaryActor, "patients", "delete")).toBe(false);

    expect(canAccessResource(secretaryActor, "appointments", "create")).toBe(true);
    expect(canAccessResource(secretaryActor, "appointments", "read")).toBe(true);
    expect(canAccessResource(secretaryActor, "appointments", "update")).toBe(true);
    expect(canAccessResource(secretaryActor, "appointments", "delete")).toBe(true);

    expect(canAccessResource(secretaryActor, "encounters", "create")).toBe(true);
    expect(canAccessResource(secretaryActor, "encounters", "read")).toBe(true);
    expect(canAccessResource(secretaryActor, "encounters", "update")).toBe(true);
    expect(canAccessResource(secretaryActor, "encounters", "delete")).toBe(true);

    expect(canAccessResource(secretaryActor, "pre_triage", "create")).toBe(true);
    expect(
      canAccessResource(secretaryActor, "pre_triage", "create", {
        preTriageEnabledForReception: false,
      }),
    ).toBe(false);

    // Released PDF delivery only
    expect(canAccessResource(secretaryActor, "ultrasound_reports", "export")).toBe(false);
    expect(
      canAccessResource(secretaryActor, "ultrasound_reports", "export", {
        releasedForReception: true,
      }),
    ).toBe(true);
    expect(
      canAccessResource(secretaryActor, "medical_documents", "export", {
        releasedForReception: true,
      }),
    ).toBe(true);

    // Strict LGPD denial of clinical records, alerts, audit logs, and clinic config
    expect(canAccessResource(secretaryActor, "clinical_records", "read")).toBe(false);
    expect(canAccessResource(secretaryActor, "clinical_records", "create")).toBe(false);
    expect(canAccessResource(secretaryActor, "clinical_alerts", "read")).toBe(false);
    expect(canAccessResource(secretaryActor, "audit_logs", "read")).toBe(false);
    expect(canAccessResource(secretaryActor, "clinic_config", "read")).toBe(false);
  });

  it("enforces DOCTOR permissions, CFM immutability on SIGNED records, and cross-doctor read continuity", () => {
    expect(canAccessResource(doctorActor, "clinical_records", "create")).toBe(true);
    expect(canAccessResource(doctorActor, "clinical_records", "read")).toBe(true);
    expect(
      canAccessResource(otherDoctorActor, "clinical_records", "read", {
        recordOwnerProfessionalId: "prof-doc-1",
      }),
    ).toBe(true);

    // Draft editable only by owner; SIGNED records cannot be updated, re-signed, or deleted
    expect(
      canAccessResource(doctorActor, "clinical_records", "update", {
        recordOwnerProfessionalId: "prof-doc-1",
        recordStatus: "DRAFT",
      }),
    ).toBe(true);
    expect(
      canAccessResource(otherDoctorActor, "clinical_records", "update", {
        recordOwnerProfessionalId: "prof-doc-1",
        recordStatus: "DRAFT",
      }),
    ).toBe(false);
    expect(
      canAccessResource(doctorActor, "clinical_records", "update", {
        recordOwnerProfessionalId: "prof-doc-1",
        recordStatus: "SIGNED",
      }),
    ).toBe(false);
    expect(
      canAccessResource(doctorActor, "clinical_records", "delete", {
        recordOwnerProfessionalId: "prof-doc-1",
      }),
    ).toBe(false);

    // Direct return/referral booking allowed for active CRM/CRP clinicians; updates/deletes remain restricted
    expect(canAccessResource(doctorActor, "appointments", "create")).toBe(true);
    expect(canAccessResource(doctorActor, "appointments", "update")).toBe(false);
    expect(canAccessResource(doctorActor, "appointments", "delete")).toBe(false);
    expect(canAccessResource(psychologistActor, "appointments", "create")).toBe(true);
    expect(canAccessResource(psychologistActor, "appointments", "update")).toBe(false);
    expect(canAccessResource(psychologistActor, "appointments", "delete")).toBe(false);
    expect(canAccessResource(psychologistWithoutCrp, "appointments", "create")).toBe(false);

    // Own queue/agenda scoping
    expect(
      canAccessResource(doctorActor, "encounters", "update", {
        recordOwnerProfessionalId: "prof-doc-1",
      }),
    ).toBe(true);
    expect(
      canAccessResource(doctorActor, "encounters", "update", {
        recordOwnerProfessionalId: "prof-doc-2",
      }),
    ).toBe(false);
  });

  it("supports dual-role ADMIN + DOCTOR for both medical care and clinic administration, while still blocking psychology", () => {
    expect(canAccessResource(dualAdminDoctorActor, "clinic_config", "update")).toBe(true);
    expect(canAccessResource(dualAdminDoctorActor, "audit_logs", "read")).toBe(true);
    expect(canAccessResource(dualAdminDoctorActor, "clinical_records", "create")).toBe(true);
    expect(canAccessResource(dualAdminDoctorActor, "clinical_records", "read")).toBe(true);
    expect(
      canAccessResource(dualAdminDoctorActor, "psychology_records", "read", {
        recordOwnerProfessionalId: "prof-psy-1",
      }),
    ).toBe(false);
  });

  it("denies inactive actors across all resources and throws AuthorizationError via assertAuthorized", () => {
    expect(canAccessResource(inactiveDoctorActor, "patients", "read")).toBe(false);
    expect(canAccessResource(inactiveDoctorActor, "clinical_records", "read")).toBe(false);

    expect(() => assertAuthorized(secretaryActor, "clinical_records", "read")).toThrow(
      AuthorizationError,
    );

    expect(() => assertAuthorized(doctorActor, "clinical_records", "read")).not.toThrow();
  });

  it("handles optional allergy alert sharing with psychology and self-only audit log reads", () => {
    expect(canAccessResource(psychologistActor, "clinical_alerts", "read")).toBe(false);
    expect(
      canAccessResource(psychologistActor, "clinical_alerts", "read", {
        allergyAlertsSharedWithPsychology: true,
      }),
    ).toBe(true);

    expect(
      canAccessResource(doctorActor, "audit_logs", "read", {
        targetUserId: doctorActor.userId,
      }),
    ).toBe(true);
    expect(
      canAccessResource(doctorActor, "audit_logs", "read", {
        targetUserId: "another-user",
      }),
    ).toBe(false);
  });

  it("restricts privacy_requests (LGPD Art. 18) strictly to active ADMIN actors", () => {
    expect(canAccessResource(adminOnlyActor, "privacy_requests", "create")).toBe(true);
    expect(canAccessResource(adminOnlyActor, "privacy_requests", "read")).toBe(true);
    expect(canAccessResource(adminOnlyActor, "privacy_requests", "update")).toBe(true);
    expect(canAccessResource(adminOnlyActor, "privacy_requests", "export")).toBe(true);
    expect(canAccessResource(adminOnlyActor, "privacy_requests", "delete")).toBe(false);
    expect(canAccessResource(adminOnlyActor, "privacy_requests", "sign")).toBe(false);

    expect(canAccessResource(dualAdminDoctorActor, "privacy_requests", "create")).toBe(true);
    expect(canAccessResource(secretaryActor, "privacy_requests", "read")).toBe(false);
    expect(canAccessResource(secretaryActor, "privacy_requests", "create")).toBe(false);
    expect(canAccessResource(doctorActor, "privacy_requests", "read")).toBe(false);
    expect(canAccessResource(psychologistActor, "privacy_requests", "read")).toBe(false);
  });
});
