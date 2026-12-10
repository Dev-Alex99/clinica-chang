import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import type { AppDatabase } from "@/db";
import { auditLogs, professionals, rooms, users } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import type { TenantScope } from "@/db/tenant-scope";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestDatabases } from "@/test/test-clinic";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import {
  ClinicalTemplateNotFoundError,
  createTemplate,
  deleteTemplate,
  listTemplates,
} from "./template-service";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-template-service",
};

describe("Clinical Templates integration tests (clinica_chang_test)", () => {
  let databases: TestDatabases;
  let scope: TenantScope;
  let db: AppDatabase;

  const runSuffix = generateUuidV7().replace(/-/g, "").slice(-10);

  let adminUserId: string;
  let secretaryUserId: string;
  let doctorUserId: string;
  let psychologistUserId: string;

  let doctorProfId: string;
  let psychologistProfId: string;
  let roomId: string;

  let adminActor: AuthActor;
  let secretaryActor: AuthActor;
  let doctorActor: AuthActor;
  let psychologistActor: AuthActor;

  beforeAll(async () => {
    databases = openTestDatabases();
    db = databases.owner;
    scope = (await createTestClinic(databases)).scope;

    adminUserId = generateUuidV7();
    secretaryUserId = generateUuidV7();
    doctorUserId = generateUuidV7();
    psychologistUserId = generateUuidV7();

    await scope.run((tx) =>
      tx.insert(users).values([
        {
          id: adminUserId,
          email: `admin-tpl-${runSuffix}@clinicachang.test`,
          passwordHash: "scrypt$test$hash",
          fullName: "Admin Templates",
          isActive: true,
        },
        {
          id: secretaryUserId,
          email: `sec-tpl-${runSuffix}@clinicachang.test`,
          passwordHash: "scrypt$test$hash",
          fullName: "Secretária Templates",
          isActive: true,
        },
        {
          id: doctorUserId,
          email: `doc-tpl-${runSuffix}@clinicachang.test`,
          passwordHash: "scrypt$test$hash",
          fullName: "Dra. Helena Chang",
          isActive: true,
        },
        {
          id: psychologistUserId,
          email: `psi-tpl-${runSuffix}@clinicachang.test`,
          passwordHash: "scrypt$test$hash",
          fullName: "Psi. Marina Costa",
          isActive: true,
        },
      ]),
    );

    roomId = generateUuidV7();
    await scope.run((tx) =>
      tx.insert(rooms).values({
        id: roomId,
        code: `TPL-${runSuffix.slice(0, 6)}`,
        namePt: "Consultório Templates",
        roomType: "GENERAL",
        isActive: true,
      }),
    );

    doctorProfId = generateUuidV7();
    psychologistProfId = generateUuidV7();

    await scope.run((tx) =>
      tx.insert(professionals).values([
        {
          id: doctorProfId,
          userId: doctorUserId,
          councilType: "CRM",
          councilNumber: `88${runSuffix.slice(0, 5)}`,
          councilUf: "BA",
          cboCode: "225125",
          defaultRoomId: roomId,
          signatureTitlePt: "Médica — Clínica Geral",
          isActive: true,
        },
        {
          id: psychologistProfId,
          userId: psychologistUserId,
          councilType: "CRP",
          councilNumber: `03/${runSuffix.slice(0, 5)}`,
          councilUf: "BA",
          cboCode: "251510",
          defaultRoomId: roomId,
          signatureTitlePt: "Psicóloga Clínica",
          isActive: true,
        },
      ]),
    );

    adminActor = {
      userId: adminUserId,
      roles: ["ADMIN"],
      activeRole: "ADMIN",
      isActive: true,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    };

    secretaryActor = {
      userId: secretaryUserId,
      roles: ["SECRETARY"],
      activeRole: "SECRETARY",
      isActive: true,
      professionalId: null,
      councilType: null,
      councilNumber: null,
    };

    doctorActor = {
      userId: doctorUserId,
      roles: ["DOCTOR"],
      activeRole: "DOCTOR",
      isActive: true,
      professionalId: doctorProfId,
      councilType: "CRM",
      councilNumber: `88${runSuffix.slice(0, 5)}`,
      councilActive: true,
    };

    psychologistActor = {
      userId: psychologistUserId,
      roles: ["PSYCHOLOGIST"],
      activeRole: "PSYCHOLOGIST",
      isActive: true,
      professionalId: psychologistProfId,
      councilType: "CRP",
      councilNumber: `03/${runSuffix.slice(0, 5)}`,
      councilActive: true,
    };
  });

  afterAll(async () => {
    await databases.end();
  });

  it("denies SECRETARY and ADMIN-only actors with 403 AuthorizationError", async () => {
    await expect(listTemplates(scope, secretaryActor, {})).rejects.toBeInstanceOf(AuthorizationError);
    await expect(listTemplates(scope, adminActor, {})).rejects.toBeInstanceOf(AuthorizationError);

    await expect(
      createTemplate(
        scope,
        secretaryActor,
        {
          category: "PRESCRIPTION",
          title: "Receita Negada",
          content: { body: "Proibido" },
        },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);

    await expect(
      createTemplate(
        scope,
        adminActor,
        {
          category: "SOAP_SNIPPET",
          title: "SOAP Negado",
          content: { subjective: "Proibido" },
        },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(AuthorizationError);
  });

  it("creates, lists ordered by title with optional category filter, enforces professional isolation, and deletes with audit trail", async () => {
    const docTplB = await createTemplate(
      scope,
      doctorActor,
      {
        category: "PRESCRIPTION",
        title: "Z - Rinite Alérgica",
        content: {
          items: [{ medication: "Budesonida 50mcg", frequency: "2x ao dia" }],
        },
      },
      CLIENT_META,
    );

    const docTplA = await createTemplate(
      scope,
      doctorActor,
      {
        category: "ULTRASOUND_REPORT",
        title: "A - Abdome Total Normal",
        content: {
          examTitle: "Ultrassonografia de Abdome Total",
          impression: "Dentro dos limites da normalidade.",
        },
      },
      CLIENT_META,
    );

    const psiTpl = await createTemplate(
      scope,
      psychologistActor,
      {
        category: "SOAP_SNIPPET",
        title: "Evolução Acolhimento Inicial",
        content: { notes: "Sessão de escuta inicial estruturada." },
      },
      CLIENT_META,
    );

    // Verify CLINICAL_TEMPLATE_CREATED audit log without leaking content
    const createAudits = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, docTplA.id),
          eq(auditLogs.action, "CLINICAL_TEMPLATE_CREATED"),
        ),
      );
    expect(createAudits).toHaveLength(1);
    expect(createAudits[0]?.actorId).toBe(doctorUserId);
    expect(createAudits[0]?.metadata).not.toHaveProperty("content");

    // Doctor sees ONLY own templates ordered alphabetically by title
    const doctorAll = await listTemplates(scope, doctorActor, {});
    expect(doctorAll.map((item) => item.id)).toEqual([docTplA.id, docTplB.id]);
    expect(doctorAll.some((item) => item.id === psiTpl.id)).toBe(false);

    // Category filter works
    const doctorRxOnly = await listTemplates(scope, doctorActor, { category: "PRESCRIPTION" });
    expect(doctorRxOnly.map((item) => item.id)).toEqual([docTplB.id]);

    // Psychologist sees ONLY own templates
    const psiAll = await listTemplates(scope, psychologistActor, {});
    expect(psiAll.map((item) => item.id)).toEqual([psiTpl.id]);

    // Cross-professional deletion is denied (403 + ACCESS_DENIED audit)
    await expect(
      deleteTemplate(scope, psychologistActor, docTplA.id, CLIENT_META),
    ).rejects.toBeInstanceOf(AuthorizationError);

    const deniedAudits = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, docTplA.id),
          eq(auditLogs.action, "ACCESS_DENIED"),
          eq(auditLogs.actorId, psychologistUserId),
        ),
      );
    expect(deniedAudits).toHaveLength(1);

    // Owner deletes own template with CLINICAL_TEMPLATE_DELETED audit log
    const deleted = await deleteTemplate(scope, doctorActor, docTplA.id, CLIENT_META);
    expect(deleted).toEqual({ id: docTplA.id, deleted: true });

    const deleteAudits = await db
      .select()
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.resourceId, docTplA.id),
          eq(auditLogs.action, "CLINICAL_TEMPLATE_DELETED"),
        ),
      );
    expect(deleteAudits).toHaveLength(1);

    // Deleting again returns 404 ClinicalTemplateNotFoundError
    await expect(
      deleteTemplate(scope, doctorActor, docTplA.id, CLIENT_META),
    ).rejects.toBeInstanceOf(ClinicalTemplateNotFoundError);
  });

  it("rejects invalid category or empty content with ZodError", async () => {
    await expect(
      createTemplate(
        scope,
        doctorActor,
        {
          category: "PRESCRIPTION",
          title: "Modelo vazio",
          content: {},
        },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(ZodError);

    await expect(
      createTemplate(
        scope,
        doctorActor,
        {
          category: "INVALID_CATEGORY" as "PRESCRIPTION",
          title: "Categoria inválida",
          content: { body: "abc" },
        },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(ZodError);
  });
});
