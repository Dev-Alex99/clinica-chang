import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AppDatabase } from "@/db";
import { auditLogs, clinicalTemplates } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor, Role } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import {
  createTemplate,
  deleteTemplate,
  duplicateTemplate,
  listTemplates,
  updateTemplate,
} from "./template-service";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-psychology-templates",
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

/** Psychology session templates never reach a non-CRP user (spec 03, D8 and D13). */
describe("psychology session templates are CRP-only", () => {
  let databases: TestDatabases;
  let db: AppDatabase;
  let clinic: TestClinic;
  let psychologist: AuthActor;
  let otherPsychologist: AuthActor;
  const actors: Record<string, AuthActor> = {};
  const secret = `Roteiro de sessão ${generateUuidV7().slice(-8)}`;
  let templateId: string;

  beforeAll(async () => {
    databases = openTestDatabases();
    db = databases.owner;
    clinic = await createTestClinic(databases);
    const crp = await clinic.fixtures.professional({ councilType: "CRP" });
    const otherCrp = await clinic.fixtures.professional({ councilType: "CRP" });
    psychologist = staffActor(crp.userId, ["PSYCHOLOGIST"], {
      id: crp.professionalId,
      councilType: "CRP",
    });
    otherPsychologist = staffActor(otherCrp.userId, ["PSYCHOLOGIST"], {
      id: otherCrp.professionalId,
      councilType: "CRP",
    });
    const crm = await clinic.fixtures.professional({ councilType: "CRM" });
    actors["DOCTOR"] = staffActor(crm.userId, ["DOCTOR"], {
      id: crm.professionalId,
      councilType: "CRM",
    });
    const adminDoctorUserId = await clinic.fixtures.user({ roles: [] });
    const adminDoctorProfile = await clinic.fixtures.member(adminDoctorUserId, {
      roles: ["ADMIN", "DOCTOR"],
      councilType: "CRM",
    });
    if (adminDoctorProfile === null) {
      throw new Error("Expected a CRM profile for the admin doctor");
    }
    actors["ADMIN + DOCTOR"] = staffActor(adminDoctorUserId, ["ADMIN", "DOCTOR"], {
      id: adminDoctorProfile,
      councilType: "CRM",
    });
    actors["SECRETARY"] = staffActor(
      await clinic.fixtures.user({ roles: ["SECRETARY"] }),
      ["SECRETARY"],
      null,
    );
    actors["ADMIN"] = staffActor(await clinic.fixtures.user({ roles: ["ADMIN"] }), ["ADMIN"], null);

    const created = await createTemplate(
      clinic.scope,
      psychologist,
      {
        category: "PSYCHOLOGY_SESSION",
        title: "Sessão de acolhimento",
        content: { fields: { sessionEvolution: secret } },
      },
      CLIENT_META,
    );
    templateId = created.id;
  });

  afterAll(async () => {
    await databases.end();
  });

  function actorFor(role: string): AuthActor {
    const actor = actors[role];
    if (actor === undefined) {
      throw new Error(`No actor for ${role}`);
    }
    return actor;
  }

  async function deniedCount(actor: AuthActor): Promise<number> {
    const rows = await db
      .select({ id: auditLogs.id, metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(and(eq(auditLogs.actorId, actor.userId), eq(auditLogs.action, "ACCESS_DENIED")));
    expect(JSON.stringify(rows)).not.toContain(secret);
    return rows.length;
  }

  async function expectRefused(actor: AuthActor, attempt: () => Promise<unknown>): Promise<void> {
    const before = await deniedCount(actor);
    const outcome = await attempt().then(
      (value) => ({ ok: true as const, value }),
      (error: unknown) => ({ ok: false as const, error }),
    );
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.error).toBeInstanceOf(AuthorizationError);
      expect(outcome.error).toMatchObject({ statusCode: 403 });
      expect(JSON.stringify(outcome.error)).not.toContain(secret);
    }
    expect(await deniedCount(actor)).toBe(before + 1);
  }

  it("lets the author list her session template, and keeps it from another psychologist", async () => {
    const own = await listTemplates(
      clinic.scope,
      psychologist,
      { category: "PSYCHOLOGY_SESSION" },
      CLIENT_META,
    );
    expect(own.map((template) => template.id)).toEqual([templateId]);
    expect(await listTemplates(clinic.scope, otherPsychologist, {}, CLIENT_META)).toEqual([]);
    await expectRefused(otherPsychologist, () =>
      duplicateTemplate(clinic.scope, otherPsychologist, templateId, CLIENT_META),
    );
  });

  it.each(["DOCTOR", "ADMIN + DOCTOR", "SECRETARY", "ADMIN"])(
    "refuses %s every psychology template operation with 403, an audited ACCESS_DENIED and no content",
    async (role) => {
      const actor = actorFor(role);
      await expectRefused(actor, () =>
        listTemplates(clinic.scope, actor, { category: "PSYCHOLOGY_SESSION" }, CLIENT_META),
      );
      await expectRefused(actor, () =>
        duplicateTemplate(clinic.scope, actor, templateId, CLIENT_META),
      );
      await expectRefused(actor, () =>
        updateTemplate(clinic.scope, actor, templateId, { title: "Alterado" }, CLIENT_META),
      );
      await expectRefused(actor, () =>
        deleteTemplate(clinic.scope, actor, templateId, CLIENT_META),
      );

      if (role !== "SECRETARY") {
        const listed = await listTemplates(clinic.scope, actor, {}, CLIENT_META);
        expect(listed.some((template) => template.category === "PSYCHOLOGY_SESSION")).toBe(false);
        expect(JSON.stringify(listed)).not.toContain(secret);
      }

      const [stored] = await db
        .select()
        .from(clinicalTemplates)
        .where(eq(clinicalTemplates.id, templateId));
      expect(stored?.title).toBe("Sessão de acolhimento");
    },
  );
});
