import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import type { AppDatabase } from "@/db";
import { auditLogs, clinicalTemplates } from "@/db/schema";
import type { TenantScope } from "@/db/tenant-scope";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { doctorActor, secretaryActor } from "@/test/test-actors";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import {
  ClinicalTemplateNotFoundError,
  ClinicalTemplateValidationError,
  createTemplate,
  deleteTemplate,
  duplicateTemplate,
  listTemplates,
  updateTemplate,
} from "./template-service";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-template-service",
};

function psychologistActor(fixture: {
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
    councilNumber: "03/12345",
    councilActive: true,
  };
}

function adminActor(userId: string): AuthActor {
  return {
    userId,
    roles: ["ADMIN"],
    activeRole: "ADMIN",
    isActive: true,
    professionalId: null,
    councilType: null,
    councilNumber: null,
  };
}

describe("clinical template service (spec 03, D8)", () => {
  let databases: TestDatabases;
  let db: AppDatabase;
  let clinic: TestClinic;
  let scope: TenantScope;
  let doctor: AuthActor;
  let colleague: AuthActor;
  let psychologist: AuthActor;
  let admin: AuthActor;
  let secretary: AuthActor;

  beforeAll(async () => {
    databases = openTestDatabases();
    db = databases.owner;
    clinic = await createTestClinic(databases);
    scope = clinic.scope;
    doctor = doctorActor(await clinic.fixtures.professional({ councilType: "CRM" }));
    colleague = doctorActor(await clinic.fixtures.professional({ councilType: "CRM" }));
    psychologist = psychologistActor(await clinic.fixtures.professional({ councilType: "CRP" }));
    admin = adminActor(await clinic.fixtures.user({ roles: ["ADMIN"] }));
    secretary = secretaryActor(await clinic.fixtures.user({ roles: ["SECRETARY"] }));
  });

  afterAll(async () => {
    await databases.end();
  });

  async function auditCount(resourceId: string, action: string): Promise<number> {
    const rows = await db
      .select({ id: auditLogs.id })
      .from(auditLogs)
      .where(and(eq(auditLogs.resourceId, resourceId), eq(auditLogs.action, action)));
    return rows.length;
  }

  it("refuses invalid content for its category with a pt-BR 422", async () => {
    const attempt = createTemplate(
      scope,
      doctor,
      { category: "PRESCRIPTION", title: "Kit vazio", content: { title: "Receita", items: [] } },
      CLIENT_META,
    );
    await expect(attempt).rejects.toBeInstanceOf(ClinicalTemplateValidationError);
    await expect(attempt).rejects.toMatchObject({
      statusCode: 422,
      userMessagePtBr: "O kit de receita precisa de ao menos um medicamento.",
    });

    await expect(
      createTemplate(
        scope,
        doctor,
        { category: "SOAP_SNIPPET", title: "Sem seção", content: { text: "Nega febre." } },
        CLIENT_META,
      ),
    ).rejects.toMatchObject({
      statusCode: 422,
      userMessagePtBr: "Escolha a seção do trecho SOAP.",
    });

    await expect(
      createTemplate(
        scope,
        doctor,
        { category: "INVALID" as "PRESCRIPTION", title: "Categoria inválida", content: {} },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(ZodError);
  });

  it("denies templates to reception and keeps an ADMIN without council from authoring", async () => {
    await expect(listTemplates(scope, secretary)).rejects.toBeInstanceOf(AuthorizationError);
    await expect(
      createTemplate(
        scope,
        admin,
        { category: "SOAP_SNIPPET", title: "Admin", content: { section: "S", text: "x" } },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);
  });

  it("lets the author edit a template and audits CLINICAL_TEMPLATE_UPDATED without content", async () => {
    const created = await createTemplate(
      scope,
      doctor,
      {
        category: "SOAP_SNIPPET",
        title: "Exame normal",
        content: { section: "O", text: "BEG, corado." },
      },
      CLIENT_META,
    );
    expect(created).toMatchObject({
      scope: "PERSONAL",
      isOwn: true,
      canEdit: true,
      compatible: true,
    });

    const updated = await updateTemplate(
      scope,
      doctor,
      created.id,
      { title: "Exame físico normal", content: { section: "O", text: "BEG, corado, hidratado." } },
      CLIENT_META,
    );
    expect(updated.title).toBe("Exame físico normal");
    expect(updated.content).toEqual({ section: "O", text: "BEG, corado, hidratado." });
    expect(updated.updatedByUserId).toBe(doctor.userId);

    const [audit] = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, created.id),
          eq(auditLogs.action, "CLINICAL_TEMPLATE_UPDATED"),
        ),
      );
    expect(audit?.actorId).toBe(doctor.userId);
    expect(JSON.stringify(audit?.metadata)).not.toContain("BEG");

    await expect(
      updateTemplate(
        scope,
        doctor,
        created.id,
        { content: { section: "O", text: "" } },
        CLIENT_META,
      ),
    ).rejects.toMatchObject({ statusCode: 422, userMessagePtBr: "Informe o texto do trecho." });
  });

  it("keeps a personal template away from colleagues: hidden, not editable, not deletable", async () => {
    const own = await createTemplate(
      scope,
      doctor,
      { category: "EXAM_REQUEST", title: "Check-up pessoal", content: { exams: ["Hemograma"] } },
      CLIENT_META,
    );
    const colleagueView = await listTemplates(scope, colleague);
    expect(colleagueView.some((template) => template.id === own.id)).toBe(false);

    await expect(
      updateTemplate(scope, colleague, own.id, { title: "Invasão" }, CLIENT_META),
    ).rejects.toBeInstanceOf(AuthorizationError);
    await expect(deleteTemplate(scope, colleague, own.id, CLIENT_META)).rejects.toBeInstanceOf(
      AuthorizationError,
    );
    expect(await auditCount(own.id, "ACCESS_DENIED")).toBe(2);
  });

  it("duplicates a visible template as a personal copy of the actor", async () => {
    const original = await createTemplate(
      scope,
      doctor,
      {
        category: "MEDICAL_CERTIFICATE",
        title: "Atestado 3 dias",
        content: { certificateKind: "AFASTAMENTO", daysOff: "3" },
      },
      CLIENT_META,
    );
    const copy = await duplicateTemplate(scope, doctor, original.id, CLIENT_META);
    expect(copy).toMatchObject({
      title: "Atestado 3 dias (cópia)",
      scope: "PERSONAL",
      category: "MEDICAL_CERTIFICATE",
      professionalId: doctor.professionalId,
    });
    expect(copy.id).not.toBe(original.id);
    expect(await auditCount(copy.id, "CLINICAL_TEMPLATE_CREATED")).toBe(1);
  });

  it("gives psychologists only their own session templates and refuses them to doctors", async () => {
    const session = await createTemplate(
      scope,
      psychologist,
      {
        category: "PSYCHOLOGY_SESSION",
        title: "Primeira sessão — anamnese",
        content: { fields: { demandOrComplaint: "Motivo da procura:" } },
      },
      CLIENT_META,
    );
    const psychologistView = await listTemplates(scope, psychologist);
    expect(psychologistView.map((template) => template.id)).toEqual([session.id]);

    await expect(
      listTemplates(scope, doctor, { category: "PSYCHOLOGY_SESSION" }),
    ).rejects.toBeInstanceOf(AuthorizationError);
    const doctorView = await listTemplates(scope, doctor);
    expect(doctorView.some((template) => template.category === "PSYCHOLOGY_SESSION")).toBe(false);
    await expect(
      createTemplate(
        scope,
        doctor,
        {
          category: "PSYCHOLOGY_SESSION",
          title: "Indevido",
          content: { fields: { sessionEvolution: "x" } },
        },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);
    await expect(
      createTemplate(
        scope,
        psychologist,
        { category: "SOAP_SNIPPET", title: "Indevido", content: { section: "S", text: "x" } },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);
    await expect(deleteTemplate(scope, doctor, session.id, CLIENT_META)).rejects.toBeInstanceOf(
      AuthorizationError,
    );
  });

  it("lists a row that no longer validates as incompatible, without content, and lets the author fix it", async () => {
    const [legacy] = await scope.run((tx) =>
      tx
        .insert(clinicalTemplates)
        .values({
          professionalId: doctor.professionalId ?? "",
          category: "SOAP_SNIPPET",
          title: "Modelo antigo",
          content: { subjective: "formato antigo" },
        })
        .returning({ id: clinicalTemplates.id }),
    );
    const legacyId = legacy?.id ?? "";

    const listed = (await listTemplates(scope, doctor)).find(
      (template) => template.id === legacyId,
    );
    expect(listed).toMatchObject({ compatible: false, content: null });

    const fixed = await updateTemplate(
      scope,
      doctor,
      legacyId,
      { content: { section: "S", text: "formato novo" } },
      CLIENT_META,
    );
    expect(fixed.compatible).toBe(true);

    await deleteTemplate(scope, doctor, legacyId, CLIENT_META);
    await expect(deleteTemplate(scope, doctor, legacyId, CLIENT_META)).rejects.toBeInstanceOf(
      ClinicalTemplateNotFoundError,
    );
    expect(await auditCount(legacyId, "CLINICAL_TEMPLATE_DELETED")).toBe(1);
  });
});
