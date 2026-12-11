import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs } from "@/db/schema";
import type { AppDatabase } from "@/db";
import type { TenantScope } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor, Role } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { getPsychologyCarryOver } from "./psychology-carry-over";
import {
  createPsychologyRecord,
  PsychologyEncounterNotFoundError,
  signPsychologyRecord,
} from "./psychology-service";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-psychology-carry-over",
};

function staffActor(
  userId: string,
  roles: readonly [Role, ...Role[]],
  professional: { readonly id: string; readonly councilType: "CRM" | "CRP" } | null,
): AuthActor {
  return {
    userId,
    roles,
    activeRole: roles[0],
    isActive: true,
    professionalId: professional?.id ?? null,
    councilType: professional?.councilType ?? null,
    councilNumber: professional === null ? null : `${professional.councilType}-TESTE`,
    ...(professional === null ? {} : { councilActive: true }),
  };
}

function psychologist(userId: string, professionalId: string): AuthActor {
  return staffActor(userId, ["PSYCHOLOGIST"], { id: professionalId, councilType: "CRP" });
}

interface Site {
  readonly clinic: TestClinic;
  newEncounter(patientId: string, professionalId: string): Promise<string>;
}

async function site(clinic: TestClinic): Promise<Site> {
  const specialtyId = await clinic.fixtures.specialty({ recordDomain: "PSYCHOLOGY" });
  const roomId = await clinic.fixtures.room();
  return {
    clinic,
    newEncounter: (patientId, professionalId) =>
      clinic.fixtures.encounter({ patientId, professionalId, specialtyId, roomId }),
  };
}

async function session(
  scope: TenantScope,
  actor: AuthActor,
  params: {
    readonly patientId: string;
    readonly encounterId: string;
    readonly sessionNumber: number;
    readonly focus: string | null;
    readonly sign: boolean;
  },
): Promise<string> {
  const created = await createPsychologyRecord(
    scope,
    actor,
    params.patientId,
    {
      encounterId: params.encounterId,
      sessionNumber: params.sessionNumber,
      content: {
        schemaVersion: 1,
        demandOrComplaint: "Queixa sigilosa.",
        sessionEvolution: "Evolução sigilosa.",
        nextSessionFocus: params.focus,
      },
    },
    CLIENT_META,
  );
  if (params.sign) {
    await signPsychologyRecord(scope, actor, created.id, CLIENT_META);
  }
  return created.id;
}

describe("getPsychologyCarryOver (previous session focus, spec 03 D13)", () => {
  let databases: TestDatabases;
  let owner: AppDatabase;
  let siteA: Site;
  let psychOne: AuthActor;
  let psychTwo: AuthActor;
  let doctor: AuthActor;
  let adminDoctor: AuthActor;
  let secretary: AuthActor;
  let admin: AuthActor;
  const tag = generateUuidV7().replace(/-/g, "").slice(-8);

  beforeAll(async () => {
    databases = openTestDatabases();
    owner = databases.owner;
    const clinic = await createTestClinic(databases);
    siteA = await site(clinic);
    const one = await clinic.fixtures.professional({ councilType: "CRP" });
    const two = await clinic.fixtures.professional({ councilType: "CRP" });
    const crm = await clinic.fixtures.professional({ councilType: "CRM" });
    psychOne = psychologist(one.userId, one.professionalId);
    psychTwo = psychologist(two.userId, two.professionalId);
    doctor = staffActor(crm.userId, ["DOCTOR"], { id: crm.professionalId, councilType: "CRM" });
    const adminDoctorUserId = await clinic.fixtures.user({ roles: [] });
    const adminDoctorProfile = await clinic.fixtures.member(adminDoctorUserId, {
      roles: ["ADMIN", "DOCTOR"],
      councilType: "CRM",
    });
    if (adminDoctorProfile === null) {
      throw new Error("Expected a CRM profile for the admin doctor");
    }
    adminDoctor = staffActor(adminDoctorUserId, ["ADMIN", "DOCTOR"], {
      id: adminDoctorProfile,
      councilType: "CRM",
    });
    secretary = staffActor(
      await clinic.fixtures.user({ roles: ["SECRETARY"] }),
      ["SECRETARY"],
      null,
    );
    admin = staffActor(await clinic.fixtures.user({ roles: ["ADMIN"] }), ["ADMIN"], null);
  });

  afterAll(async () => {
    await databases.end();
  });

  function professionalOf(actor: AuthActor): string {
    if (actor.professionalId === null) {
      throw new Error("Expected a professional profile");
    }
    return actor.professionalId;
  }

  it("gives each psychologist only the focus of her own last signed session of the patient", async () => {
    const { scope } = siteA.clinic;
    const patientId = await siteA.clinic.fixtures.patient();
    const focusOne = `Foco da psicóloga 1 ${tag}`;
    const focusTwo = `Foco da psicóloga 2 ${tag}`;
    const oneFirst = await session(scope, psychOne, {
      patientId,
      encounterId: await siteA.newEncounter(patientId, professionalOf(psychOne)),
      sessionNumber: 6,
      focus: "Foco antigo",
      sign: true,
    });
    const oneLast = await session(scope, psychOne, {
      patientId,
      encounterId: await siteA.newEncounter(patientId, professionalOf(psychOne)),
      sessionNumber: 7,
      focus: focusOne,
      sign: true,
    });
    const twoLast = await session(scope, psychTwo, {
      patientId,
      encounterId: await siteA.newEncounter(patientId, professionalOf(psychTwo)),
      sessionNumber: 3,
      focus: focusTwo,
      sign: true,
    });
    expect(oneFirst).not.toBe(oneLast);

    const forOne = await getPsychologyCarryOver(
      scope,
      psychOne,
      await siteA.newEncounter(patientId, professionalOf(psychOne)),
      CLIENT_META,
    );
    expect(forOne).toMatchObject({
      sourceRecordId: oneLast,
      sessionNumber: 7,
      nextSessionFocus: focusOne,
    });
    expect(forOne?.signedAt).toBeInstanceOf(Date);

    const forTwo = await getPsychologyCarryOver(
      scope,
      psychTwo,
      await siteA.newEncounter(patientId, professionalOf(psychTwo)),
      CLIENT_META,
    );
    expect(forTwo).toMatchObject({
      sourceRecordId: twoLast,
      sessionNumber: 3,
      nextSessionFocus: focusTwo,
    });

    const [viewed] = await owner
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.actorId, psychOne.userId),
          eq(auditLogs.action, "PSYCHOLOGY_RECORD_VIEWED"),
          eq(auditLogs.resourceId, oneLast),
        ),
      );
    expect(viewed?.metadata).toMatchObject({ viewType: "carry-over" });
    expect(JSON.stringify(viewed?.metadata)).not.toContain(focusOne);
  });

  it("returns null for a patient without a signed session, and ignores drafts", async () => {
    const { scope } = siteA.clinic;
    const patientId = await siteA.clinic.fixtures.patient();
    const current = await siteA.newEncounter(patientId, professionalOf(psychOne));
    expect(await getPsychologyCarryOver(scope, psychOne, current, CLIENT_META)).toBeNull();

    const signed = await session(scope, psychOne, {
      patientId,
      encounterId: await siteA.newEncounter(patientId, professionalOf(psychOne)),
      sessionNumber: 1,
      focus: "Foco assinado",
      sign: true,
    });
    await session(scope, psychOne, {
      patientId,
      encounterId: await siteA.newEncounter(patientId, professionalOf(psychOne)),
      sessionNumber: 2,
      focus: "Foco de rascunho",
      sign: false,
    });

    const carried = await getPsychologyCarryOver(scope, psychOne, current, CLIENT_META);
    expect(carried).toMatchObject({
      sourceRecordId: signed,
      sessionNumber: 1,
      nextSessionFocus: "Foco assinado",
    });
  });

  it("refuses another psychologist's encounter with 403 and an audited ACCESS_DENIED", async () => {
    const { scope } = siteA.clinic;
    const patientId = await siteA.clinic.fixtures.patient();
    await session(scope, psychOne, {
      patientId,
      encounterId: await siteA.newEncounter(patientId, professionalOf(psychOne)),
      sessionNumber: 1,
      focus: `Foco alheio ${tag}`,
      sign: true,
    });
    const encounterOfOne = await siteA.newEncounter(patientId, professionalOf(psychOne));

    await expect(
      getPsychologyCarryOver(scope, psychTwo, encounterOfOne, CLIENT_META),
    ).rejects.toBeInstanceOf(AuthorizationError);
    const denials = await owner
      .select()
      .from(auditLogs)
      .where(and(eq(auditLogs.actorId, psychTwo.userId), eq(auditLogs.action, "ACCESS_DENIED")));
    expect(denials.length).toBeGreaterThan(0);
  });

  it.each([
    ["DOCTOR", () => doctor],
    ["ADMIN + DOCTOR", () => adminDoctor],
    ["SECRETARY", () => secretary],
    ["ADMIN", () => admin],
  ] as const)(
    "refuses %s with 403, an audited ACCESS_DENIED and no content",
    async (_role, actorOf) => {
      const actor = actorOf();
      const { scope } = siteA.clinic;
      const patientId = await siteA.clinic.fixtures.patient();
      const secret = `Foco restrito ${tag} ${_role}`;
      await session(scope, psychOne, {
        patientId,
        encounterId: await siteA.newEncounter(patientId, professionalOf(psychOne)),
        sessionNumber: 4,
        focus: secret,
        sign: true,
      });
      const current = await siteA.newEncounter(patientId, professionalOf(psychOne));

      const outcome = await getPsychologyCarryOver(scope, actor, current, CLIENT_META).then(
        (value) => ({ ok: true as const, value }),
        (error: unknown) => ({ ok: false as const, error }),
      );
      expect(outcome.ok).toBe(false);
      if (!outcome.ok) {
        expect(outcome.error).toBeInstanceOf(AuthorizationError);
        expect(JSON.stringify(outcome.error)).not.toContain(secret);
      }

      const denials = await owner
        .select()
        .from(auditLogs)
        .where(and(eq(auditLogs.actorId, actor.userId), eq(auditLogs.action, "ACCESS_DENIED")));
      expect(denials.length).toBeGreaterThan(0);
      expect(JSON.stringify(denials.map((row) => row.metadata))).not.toContain(secret);
      const views = await owner
        .select()
        .from(auditLogs)
        .where(
          and(
            eq(auditLogs.actorId, actor.userId),
            eq(auditLogs.action, "PSYCHOLOGY_RECORD_VIEWED"),
          ),
        );
      expect(views).toEqual([]);
    },
  );

  it("never carries a session of clinic A into clinic B for a psychologist of both clinics", async () => {
    const clinicB = await createTestClinic(databases);
    const siteB = await site(clinicB);
    const shared = await siteA.clinic.fixtures.professional({ councilType: "CRP" });
    const profileInB = await clinicB.fixtures.member(shared.userId, {
      roles: ["PSYCHOLOGIST"],
      councilType: "CRP",
    });
    if (profileInB === null) {
      throw new Error("Expected a CRP profile in clinic B");
    }
    const inA = psychologist(shared.userId, shared.professionalId);
    const inB = psychologist(shared.userId, profileInB);
    const patientA = await siteA.clinic.fixtures.patient();
    const patientB = await clinicB.fixtures.patient();
    const focusA = `Foco da clínica A ${tag}`;
    await session(siteA.clinic.scope, inA, {
      patientId: patientA,
      encounterId: await siteA.newEncounter(patientA, shared.professionalId),
      sessionNumber: 9,
      focus: focusA,
      sign: true,
    });
    const nextInA = await siteA.newEncounter(patientA, shared.professionalId);
    expect(
      (await getPsychologyCarryOver(siteA.clinic.scope, inA, nextInA, CLIENT_META))
        ?.nextSessionFocus,
    ).toBe(focusA);

    const encounterInB = await siteB.newEncounter(patientB, profileInB);
    expect(await getPsychologyCarryOver(clinicB.scope, inB, encounterInB, CLIENT_META)).toBeNull();
    await expect(
      getPsychologyCarryOver(clinicB.scope, inB, nextInA, CLIENT_META),
    ).rejects.toBeInstanceOf(PsychologyEncounterNotFoundError);
  });
});
