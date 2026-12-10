import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import type { AppDatabase } from "@/db";
import {
  auditLogs,
  encounters,
  patients,
  professionals,
  rooms,
  specialties,
  users,
} from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import type { TenantScope } from "@/db/tenant-scope";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestDatabases } from "@/test/test-clinic";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { PatientNotFoundError } from "@/lib/patients/patient-service";
import {
  createReferral,
  listReferrals,
  ReferralAlreadyResolvedError,
  ReferralNotFoundError,
  ReferralValidationError,
  resolveReferral,
} from "./referral-service";

describe("Internal referrals & return suggestions service integration tests", () => {
  let databases: TestDatabases;
  let scope: TenantScope;
  let db: AppDatabase;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);

  let doctorActor: AuthActor;
  let psychologistActor: AuthActor;
  let secretaryActor: AuthActor;
  let adminActor: AuthActor;

  let doctorProfId: string;
  let targetProfId: string;
  let targetSpecialtyId: string;
  let patientId: string;
  let sourceEncounterId: string;

  let sameDayReferralId: string;
  let returnSuggestionId: string;

  const clientMeta: RequestClientMetadata = {
    ipAddress: "127.0.0.1",
    userAgent: "vitest-referral-service",
  };

  beforeAll(async () => {
    databases = openTestDatabases();
    db = databases.owner;
    scope = (await createTestClinic(databases)).scope;

    const doctorUserId = generateUuidV7();
    doctorProfId = generateUuidV7();
    const targetUserId = generateUuidV7();
    targetProfId = generateUuidV7();
    const secretaryUserId = generateUuidV7();
    const adminUserId = generateUuidV7();

    const dummyHash =
      "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

    await scope.run((tx) =>
      tx.insert(users).values([
        {
          id: doctorUserId,
          email: `doc.ref.${runSuffix}@clinicachang.local`,
          passwordHash: dummyHash,
          fullName: "Dr. Carlos Chang Encaminhamento",
        },
        {
          id: targetUserId,
          email: `psy.ref.${runSuffix}@clinicachang.local`,
          passwordHash: dummyHash,
          fullName: "Dra. Beatriz Psicóloga Destino",
        },
        {
          id: secretaryUserId,
          email: `sec.ref.${runSuffix}@clinicachang.local`,
          passwordHash: dummyHash,
          fullName: "Secretária Encaminhamento Teste",
        },
        {
          id: adminUserId,
          email: `adm.ref.${runSuffix}@clinicachang.local`,
          passwordHash: dummyHash,
          fullName: "Admin Encaminhamento Teste",
        },
      ]),
    );

    const roomId = generateUuidV7();
    await scope.run((tx) =>
      tx.insert(rooms).values({
        id: roomId,
        code: `R${runSuffix.slice(-6)}`,
        namePt: `Consultório Ref ${runSuffix.slice(-4)}`,
        roomType: "GENERAL",
      }),
    );

    const sourceSpecialtyId = generateUuidV7();
    targetSpecialtyId = generateUuidV7();
    await scope.run((tx) =>
      tx.insert(specialties).values([
        {
          id: sourceSpecialtyId,
          code: `CG_${runSuffix.slice(-6)}`,
          namePt: "Clínica Geral",
          recordDomain: "MEDICAL",
        },
        {
          id: targetSpecialtyId,
          code: `USG_${runSuffix.slice(-6)}`,
          namePt: "Ultrassonografia",
          recordDomain: "MEDICAL",
        },
      ]),
    );

    await scope.run((tx) =>
      tx.insert(professionals).values([
        {
          id: doctorProfId,
          userId: doctorUserId,
          councilType: "CRM",
          councilNumber: `M${runSuffix.slice(-6)}`,
          councilUf: "BA",
          cboCode: "225125",
          defaultRoomId: roomId,
          signatureTitlePt: `Dr. Carlos Chang — CRM-BA M${runSuffix.slice(-6)}`,
        },
        {
          id: targetProfId,
          userId: targetUserId,
          councilType: "CRP",
          councilNumber: `P${runSuffix.slice(-6)}`,
          councilUf: "BA",
          cboCode: "251510",
          defaultRoomId: roomId,
          signatureTitlePt: `Dra. Beatriz — CRP-BA P${runSuffix.slice(-6)}`,
        },
      ]),
    );

    patientId = generateUuidV7();
    await scope.run((tx) =>
      tx.insert(patients).values({
        id: patientId,
        fullName: `João Legal ${runSuffix}`,
        socialName: `João Social ${runSuffix}`,
        birthDate: "1985-04-12",
        biologicalSex: "MALE",
        motherName: "Maria Teste",
        phone: "71999997777",
        createdBy: secretaryUserId,
      }),
    );

    sourceEncounterId = generateUuidV7();
    await scope.run((tx) =>
      tx.insert(encounters).values({
        id: sourceEncounterId,
        patientId,
        professionalId: doctorProfId,
        specialtyId: sourceSpecialtyId,
        roomId,
        queueNumber: `N${runSuffix.slice(-4)}`,
        priorityLevel: "NORMAL",
        status: "IN_PROGRESS",
        checkedInBy: secretaryUserId,
      }),
    );

    doctorActor = {
      userId: doctorUserId,
      roles: ["DOCTOR"],
      isActive: true,
      professionalId: doctorProfId,
      councilType: "CRM",
      councilNumber: `M${runSuffix.slice(-6)}`,
      councilActive: true,
    };

    psychologistActor = {
      userId: targetUserId,
      roles: ["PSYCHOLOGIST"],
      isActive: true,
      professionalId: targetProfId,
      councilType: "CRP",
      councilNumber: `P${runSuffix.slice(-6)}`,
      councilActive: true,
    };

    secretaryActor = {
      userId: secretaryUserId,
      roles: ["SECRETARY"],
      isActive: true,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    };

    adminActor = {
      userId: adminUserId,
      roles: ["ADMIN"],
      isActive: true,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    };
  });

  afterAll(async () => {
    await databases.end();
  });

  it("allows doctor to create a same-day internal referral and a 30-day return suggestion with atomic audit logs", async () => {
    const returnSuggestion = await createReferral(
      scope,
      doctorActor,
      {
        patientId,
        sourceEncounterId,
        kind: "RETURN_SUGGESTION",
        urgency: "SCHEDULED",
        suggestedDays: 30,
        notes: "Retorno em 30 dias com exames laboratoriais.",
      },
      clientMeta,
    );

    returnSuggestionId = returnSuggestion.id;

    expect(returnSuggestion.patientId).toBe(patientId);
    expect(returnSuggestion.patientDisplayName).toBe(`João Social ${runSuffix}`);
    expect(returnSuggestion.fromProfessionalId).toBe(doctorProfId);
    expect(returnSuggestion.fromProfessionalName).toBe("Dr. Carlos Chang Encaminhamento");
    expect(returnSuggestion.kind).toBe("RETURN_SUGGESTION");
    expect(returnSuggestion.urgency).toBe("SCHEDULED");
    expect(returnSuggestion.suggestedDays).toBe(30);
    expect(returnSuggestion.status).toBe("PENDING");
    expect(returnSuggestion.resolvedByUserId).toBeNull();
    expect(returnSuggestion.resolvedAt).toBeNull();

    const sameDayReferral = await createReferral(
      scope,
      doctorActor,
      {
        patientId,
        sourceEncounterId,
        kind: "INTERNAL_REFERRAL",
        urgency: "SAME_DAY",
        targetSpecialtyId,
        targetProfessionalId: targetProfId,
        notes: "Avaliação complementar no mesmo dia.",
      },
      clientMeta,
    );

    sameDayReferralId = sameDayReferral.id;

    expect(sameDayReferral.kind).toBe("INTERNAL_REFERRAL");
    expect(sameDayReferral.urgency).toBe("SAME_DAY");
    expect(sameDayReferral.targetSpecialtyId).toBe(targetSpecialtyId);
    expect(sameDayReferral.targetSpecialtyName).toBe("Ultrassonografia");
    expect(sameDayReferral.targetProfessionalId).toBe(targetProfId);
    expect(sameDayReferral.targetProfessionalName).toBe("Dra. Beatriz Psicóloga Destino");
    expect(sameDayReferral.status).toBe("PENDING");

    const createdAudits = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.patientId, patientId),
          eq(auditLogs.action, "INTERNAL_REFERRAL_CREATED"),
        ),
      );
    expect(createdAudits).toHaveLength(2);
    expect(createdAudits.every((log) => log.resourceType === "internal_referral")).toBe(true);
  });

  it("allows secretary to list pending items ordered SAME_DAY first and resolve them", async () => {
    const pendingList = await listReferrals(scope, secretaryActor, {});
    const relevant = pendingList.filter((item) => item.patientId === patientId);

    expect(relevant).toHaveLength(2);
    expect(relevant[0]?.id).toBe(sameDayReferralId);
    expect(relevant[0]?.urgency).toBe("SAME_DAY");
    expect(relevant[1]?.id).toBe(returnSuggestionId);
    expect(relevant[1]?.urgency).toBe("SCHEDULED");

    const onlyReturnSuggestions = await listReferrals(
      scope,
      secretaryActor,
      { status: "PENDING", kind: "RETURN_SUGGESTION" },
    );
    expect(onlyReturnSuggestions.some((item) => item.id === returnSuggestionId)).toBe(true);
    expect(onlyReturnSuggestions.some((item) => item.id === sameDayReferralId)).toBe(false);

    const enqueued = await resolveReferral(
      scope,
      secretaryActor,
      sameDayReferralId,
      { status: "ENQUEUED" },
      clientMeta,
    );
    expect(enqueued.status).toBe("ENQUEUED");
    expect(enqueued.resolvedByUserId).toBe(secretaryActor.userId);
    expect(enqueued.resolvedAt).toBeInstanceOf(Date);

    const scheduled = await resolveReferral(
      scope,
      adminActor,
      returnSuggestionId,
      { status: "SCHEDULED" },
      clientMeta,
    );
    expect(scheduled.status).toBe("SCHEDULED");
    expect(scheduled.resolvedByUserId).toBe(adminActor.userId);
    expect(scheduled.resolvedAt).toBeInstanceOf(Date);

    await expect(
      resolveReferral(scope, secretaryActor, sameDayReferralId, { status: "DISMISSED" }, clientMeta),
    ).rejects.toBeInstanceOf(ReferralAlreadyResolvedError);

    const resolvedAudits = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.patientId, patientId),
          eq(auditLogs.action, "INTERNAL_REFERRAL_RESOLVED"),
        ),
      );
    expect(resolvedAudits).toHaveLength(2);
  });

  it("enforces RBAC: secretary cannot create, doctor/psychologist cannot resolve", async () => {
    await expect(
      createReferral(
        scope,
        secretaryActor,
        {
          patientId,
          kind: "INTERNAL_REFERRAL",
          urgency: "SAME_DAY",
        },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);

    await expect(
      createReferral(
        scope,
        adminActor,
        {
          patientId,
          kind: "RETURN_SUGGESTION",
          urgency: "SCHEDULED",
          suggestedDays: 15,
        },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);

    const psychologistReferral = await createReferral(
      scope,
      psychologistActor,
      {
        patientId,
        kind: "RETURN_SUGGESTION",
        urgency: "SCHEDULED",
        suggestedDays: 14,
        notes: "Retorno quinzenal de acompanhamento.",
      },
      clientMeta,
    );

    await expect(
      resolveReferral(
        scope,
        doctorActor,
        psychologistReferral.id,
        { status: "SCHEDULED" },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);

    await expect(
      resolveReferral(
        scope,
        psychologistActor,
        psychologistReferral.id,
        { status: "DISMISSED" },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);

    const dismissed = await resolveReferral(
      scope,
      secretaryActor,
      psychologistReferral.id,
      { status: "DISMISSED" },
      clientMeta,
    );
    expect(dismissed.status).toBe("DISMISSED");
  });

  it("rejects invalid references, unknown IDs, and malformed payloads", async () => {
    await expect(
      createReferral(
        scope,
        doctorActor,
        {
          patientId: generateUuidV7(),
          kind: "INTERNAL_REFERRAL",
          urgency: "SAME_DAY",
        },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(PatientNotFoundError);

    await expect(
      createReferral(
        scope,
        doctorActor,
        {
          patientId,
          sourceEncounterId: generateUuidV7(),
          kind: "INTERNAL_REFERRAL",
          urgency: "SAME_DAY",
        },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(ReferralValidationError);

    await expect(
      createReferral(
        scope,
        doctorActor,
        {
          patientId,
          kind: "RETURN_SUGGESTION",
          urgency: "SCHEDULED",
          suggestedDays: 0,
        },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(ZodError);

    await expect(
      resolveReferral(
        scope,
        secretaryActor,
        generateUuidV7(),
        { status: "ENQUEUED" },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(ReferralNotFoundError);
  });
});
