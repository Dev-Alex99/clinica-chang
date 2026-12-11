import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs, clinicalTemplates } from "@/db/schema";
import { backendPid, waitUntilBlockedBehind } from "@/test/lock-waits";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { doctorActor } from "@/test/test-actors";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import {
  ClinicalTemplateNotFoundError,
  createTemplate,
  deleteTemplate,
  listTemplates,
  shareTemplate,
  updateTemplate,
} from "./template-service";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-template-sharing",
};

function withRoles(actor: AuthActor, roles: AuthActor["roles"]): AuthActor {
  return { ...actor, roles };
}

describe("clinic templates: sharing, shortcuts and isolation (spec 03, D8)", () => {
  let databases: TestDatabases;
  let clinicA: TestClinic;
  let clinicB: TestClinic;
  let author: AuthActor;
  let colleague: AuthActor;
  let adminDoctor: AuthActor;
  let adminOnly: AuthActor;
  let doctorB: AuthActor;
  let psychologist: AuthActor;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinicA = await createTestClinic(databases);
    clinicB = await createTestClinic(databases);
    author = doctorActor(await clinicA.fixtures.professional({ councilType: "CRM" }));
    colleague = doctorActor(await clinicA.fixtures.professional({ councilType: "CRM" }));
    adminDoctor = withRoles(
      doctorActor(await clinicA.fixtures.professional({ councilType: "CRM" })),
      ["ADMIN", "DOCTOR"],
    );
    adminOnly = {
      userId: await clinicA.fixtures.user({ roles: ["ADMIN"] }),
      roles: ["ADMIN"],
      activeRole: "ADMIN",
      isActive: true,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    };
    doctorB = doctorActor(await clinicB.fixtures.professional({ councilType: "CRM" }));
    const psychologistFixture = await clinicA.fixtures.professional({ councilType: "CRP" });
    psychologist = {
      userId: psychologistFixture.userId,
      roles: ["PSYCHOLOGIST"],
      activeRole: "PSYCHOLOGIST",
      isActive: true,
      professionalId: psychologistFixture.professionalId,
      councilType: "CRP",
      councilNumber: "03/1",
      councilActive: true,
    };
  });

  afterAll(async () => {
    await databases.end();
  });

  async function sharedKit(title: string) {
    const personal = await createTemplate(
      clinicA.scope,
      author,
      {
        category: "PRESCRIPTION",
        title,
        content: {
          items: [{ medication: "Amoxicilina 500mg", frequency: "8/8h" }],
          prescriptionCategory: "ANTIMICROBIAL",
        },
      },
      CLIENT_META,
    );
    return shareTemplate(clinicA.scope, author, personal.id, CLIENT_META);
  }

  it("shares a copy with the clinic, audited, which colleagues see but cannot edit", async () => {
    const shared = await sharedKit("Amigdalite — protocolo");
    expect(shared).toMatchObject({
      scope: "CLINIC",
      professionalId: author.professionalId,
      isOwn: true,
    });

    const audits = await databases.owner
      .select()
      .from(auditLogs)
      .where(
        and(eq(auditLogs.resourceId, shared.id), eq(auditLogs.action, "CLINICAL_TEMPLATE_SHARED")),
      );
    expect(audits).toHaveLength(1);

    const colleagueView = (await listTemplates(clinicA.scope, colleague)).find(
      (template) => template.id === shared.id,
    );
    expect(colleagueView).toMatchObject({
      scope: "CLINIC",
      isOwn: false,
      canEdit: false,
      compatible: true,
    });

    await expect(
      updateTemplate(clinicA.scope, colleague, shared.id, { title: "Alterado" }, CLIENT_META),
    ).rejects.toBeInstanceOf(AuthorizationError);
    await expect(
      deleteTemplate(clinicA.scope, colleague, shared.id, CLIENT_META),
    ).rejects.toBeInstanceOf(AuthorizationError);
  });

  describe("sharing the same template again (review I6)", () => {
    async function personalKit(title: string) {
      return createTemplate(
        clinicA.scope,
        author,
        {
          category: "PRESCRIPTION",
          title,
          content: { items: [{ medication: "Dipirona 500 mg" }], prescriptionCategory: "SIMPLE" },
        },
        CLIENT_META,
      );
    }

    async function clinicCopiesOf(title: string): Promise<number> {
      const rows = await databases.owner
        .select({ id: clinicalTemplates.id })
        .from(clinicalTemplates)
        .where(
          and(
            eq(clinicalTemplates.clinicId, clinicA.clinicId),
            eq(clinicalTemplates.title, title),
            eq(clinicalTemplates.scope, "CLINIC"),
          ),
        );
      return rows.length;
    }

    it("answers the clinic copy it already made instead of a second one", async () => {
      const personal = await personalKit("Cefaleia — kit (idempotente)");

      const first = await shareTemplate(clinicA.scope, author, personal.id, CLIENT_META);
      const again = await shareTemplate(clinicA.scope, author, personal.id, CLIENT_META);

      expect(again.id).toBe(first.id);
      expect(await clinicCopiesOf(personal.title)).toBe(1);
    });

    it("makes one clinic copy when two shares of it arrive together", async () => {
      const personal = await personalKit("Lombalgia — kit (concorrente)");
      const racers: Promise<unknown>[] = [];

      await clinicA.scope.run(async (tx) => {
        // Holds the personal template, so both shares queue before either copies it.
        await tx
          .select({ id: clinicalTemplates.id })
          .from(clinicalTemplates)
          .where(eq(clinicalTemplates.id, personal.id))
          .for("update");
        const holder = await backendPid(tx);
        for (const count of [1, 2]) {
          racers.push(
            shareTemplate(clinicA.scope, author, personal.id, CLIENT_META).then(
              (view) => view.id,
              (error: unknown) => error,
            ),
          );
          await waitUntilBlockedBehind(databases.owner, holder, count);
        }
      });
      const [a, b] = await Promise.all(racers);

      expect(typeof a).toBe("string");
      expect(b).toBe(a);
      expect(await clinicCopiesOf(personal.title)).toBe(1);
    });

    it("answers 422 to a snippet whose shortcut a racing save just took, never a 500", async () => {
      const racingTrigger = `r${Date.now().toString(36)}`;
      const professionalId = author.professionalId;
      if (professionalId === null) {
        throw new Error("The author is a doctor with a professional profile");
      }
      let racer: Promise<unknown> = Promise.resolve();

      await clinicA.scope.run(async (tx) => {
        // Another save of the same shortcut, inserted and not committed yet.
        await tx.insert(clinicalTemplates).values({
          professionalId,
          category: "SOAP_SNIPPET",
          title: "Atalho concorrente",
          trigger: racingTrigger,
          content: { section: "S", text: "Primeiro." },
        });
        racer = createTemplate(
          clinicA.scope,
          author,
          {
            category: "SOAP_SNIPPET",
            title: "Atalho repetido",
            trigger: racingTrigger,
            content: { section: "S", text: "Segundo." },
          },
          CLIENT_META,
        ).then(
          () => "created",
          (error: unknown) => error,
        );
        await waitUntilBlockedBehind(databases.owner, await backendPid(tx));
      });

      expect(await racer).toMatchObject({
        statusCode: 422,
        userMessagePtBr: "Já existe um atalho com esse nome.",
      });
    });

    it("answers 404, copying nothing, to a share racing the deletion of its source", async () => {
      const personal = await personalKit("Gastrite — kit (removido)");
      let racer: Promise<unknown> = Promise.resolve();

      await clinicA.scope.run(async (tx) => {
        await tx.delete(clinicalTemplates).where(eq(clinicalTemplates.id, personal.id));
        racer = shareTemplate(clinicA.scope, author, personal.id, CLIENT_META).then(
          () => "shared",
          (error: unknown) => error,
        );
        await waitUntilBlockedBehind(databases.owner, await backendPid(tx));
      });

      expect(await racer).toBeInstanceOf(ClinicalTemplateNotFoundError);
      expect(await clinicCopiesOf(personal.title)).toBe(0);
    });
  });

  it("lets an ADMIN edit and remove a clinic template", async () => {
    const shared = await sharedKit("Sinusite — protocolo");
    const adminView = (await listTemplates(clinicA.scope, adminDoctor)).find(
      (template) => template.id === shared.id,
    );
    expect(adminView?.canEdit).toBe(true);

    const renamed = await updateTemplate(
      clinicA.scope,
      adminDoctor,
      shared.id,
      { title: "Sinusite aguda — protocolo" },
      CLIENT_META,
    );
    expect(renamed).toMatchObject({
      title: "Sinusite aguda — protocolo",
      updatedByUserId: adminDoctor.userId,
    });

    const adminOnlyView = await listTemplates(clinicA.scope, adminOnly);
    expect(adminOnlyView.every((template) => template.scope === "CLINIC")).toBe(true);
    expect(adminOnlyView.some((template) => template.id === shared.id)).toBe(true);

    await deleteTemplate(clinicA.scope, adminOnly, shared.id, CLIENT_META);
    await expect(
      deleteTemplate(clinicA.scope, adminOnly, shared.id, CLIENT_META),
    ).rejects.toBeInstanceOf(ClinicalTemplateNotFoundError);
  });

  it("keeps snippet shortcuts unique per author and per clinic", async () => {
    const snippet = (trigger: string) => ({
      category: "SOAP_SNIPPET" as const,
      title: `Atalho ${trigger}`,
      trigger,
      content: { section: "S" as const, text: "Nega febre, tosse ou dispneia." },
    });
    const first = await createTemplate(clinicA.scope, author, snippet(".ivas"), CLIENT_META);
    expect(first.trigger).toBe("ivas");

    await expect(
      createTemplate(clinicA.scope, author, snippet("ivas"), CLIENT_META),
    ).rejects.toMatchObject({
      statusCode: 422,
      userMessagePtBr: "Já existe um atalho com esse nome.",
    });
    const colleagues = await createTemplate(clinicA.scope, colleague, snippet("ivas"), CLIENT_META);
    expect(colleagues.trigger).toBe("ivas");

    await shareTemplate(clinicA.scope, author, first.id, CLIENT_META);
    // Review N13: the colleague has no shortcut ".ivas" to rename; the clash is with the clinic's.
    await expect(
      shareTemplate(clinicA.scope, colleague, colleagues.id, CLIENT_META),
    ).rejects.toMatchObject({
      statusCode: 422,
      userMessagePtBr:
        "Outro modelo da clínica já usa o atalho .ivas. Altere o atalho deste modelo antes de compartilhá-lo.",
    });

    await expect(
      createTemplate(
        clinicA.scope,
        author,
        {
          category: "EXAM_REQUEST",
          title: "Com atalho",
          trigger: "exames",
          content: { exams: ["Hemograma"] },
        },
        CLIENT_META,
      ),
    ).rejects.toMatchObject({
      statusCode: 422,
      userMessagePtBr: "Apenas trechos SOAP podem ter atalho.",
    });
  });

  it("shares one of two snippets with the same shortcut shared at once, refusing the other with 422 (review N13)", async () => {
    const snippet = {
      category: "SOAP_SNIPPET" as const,
      title: "Atalho disputado",
      trigger: "dpoc",
      content: { section: "S" as const, text: "Dispneia." },
    };
    const mine = await createTemplate(clinicA.scope, author, snippet, CLIENT_META);
    const theirs = await createTemplate(clinicA.scope, colleague, snippet, CLIENT_META);

    const outcomes = await Promise.allSettled([
      shareTemplate(clinicA.scope, author, mine.id, CLIENT_META),
      shareTemplate(clinicA.scope, colleague, theirs.id, CLIENT_META),
    ]);

    expect(outcomes.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    const refusal = outcomes.find((outcome) => outcome.status === "rejected");
    expect(refusal?.status === "rejected" ? refusal.reason : null).toMatchObject({
      statusCode: 422,
      userMessagePtBr:
        "Outro modelo da clínica já usa o atalho .dpoc. Altere o atalho deste modelo antes de compartilhá-lo.",
    });
  });

  it("never shares psychology session templates", async () => {
    const session = await createTemplate(
      clinicA.scope,
      psychologist,
      {
        category: "PSYCHOLOGY_SESSION",
        title: "Sessão de retorno",
        content: { fields: { sessionEvolution: "Retomada:" } },
      },
      CLIENT_META,
    );
    await expect(
      shareTemplate(clinicA.scope, psychologist, session.id, CLIENT_META),
    ).rejects.toBeInstanceOf(AuthorizationError);
  });

  it("keeps clinic A's shared templates out of clinic B", async () => {
    const shared = await sharedKit("Protocolo da clínica A");
    const viewB = await listTemplates(clinicB.scope, doctorB);
    expect(
      viewB.some((template) => template.id === shared.id || template.title === shared.title),
    ).toBe(false);

    await expect(
      updateTemplate(clinicB.scope, doctorB, shared.id, { title: "Invasão" }, CLIENT_META),
    ).rejects.toBeInstanceOf(ClinicalTemplateNotFoundError);
    await expect(
      shareTemplate(clinicB.scope, doctorB, shared.id, CLIENT_META),
    ).rejects.toBeInstanceOf(ClinicalTemplateNotFoundError);
  });
});
