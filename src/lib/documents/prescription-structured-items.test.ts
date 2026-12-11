import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ZodError } from "zod";
import { clinics, patients } from "@/db/schema";
import type { TenantScope } from "@/db/tenant-scope";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { LocalFilesystemObjectStore } from "@/lib/storage/local-object-store";
import { createTemplate, listTemplates } from "@/lib/templates/template-service";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { doctorActor } from "@/test/test-actors";
import { extractPdfRawStreamText } from "@/test/pdf-text";
import {
  createClinicalDocument,
  createClinicalDocumentSchema,
  downloadClinicalDocumentPdf,
  listClinicalDocuments,
} from "./document-service";
import type { CreateClinicalDocumentInput } from "./document-service";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-prescription-structured-items",
};

/** Spec 03, D9: route from a closed list, duration as days, continuous use or as needed. */
describe("structured prescription items (Rx 2.0)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let scope: TenantScope;
  let doctor: AuthActor;
  let tempDir: string;
  let documentStore: LocalFilesystemObjectStore;
  let encounter: { readonly patientId: string; readonly encounterId: string };

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    scope = clinic.scope;
    tempDir = await mkdtemp(join(tmpdir(), "clinica-chang-rx-structured-"));
    documentStore = new LocalFilesystemObjectStore(join(tempDir, "documents"), "test-documents");
    const professional = await clinic.fixtures.professional({ councilType: "CRM" });
    doctor = doctorActor(professional);
    const patientId = await clinic.fixtures.patient();
    // The Receita de Controle Especial prints the patient's full address and the clinic's phone.
    await scope.run((tx) =>
      tx
        .update(patients)
        .set({
          addressStreet: "Rua das Flores",
          addressNumber: "10",
          addressNeighborhood: "Centro",
          addressCity: "Pau Brasil",
          addressUf: "BA",
        })
        .where(eq(patients.id, patientId)),
    );
    await databases.owner
      .update(clinics)
      .set({ phone: "(73) 3284-1234" })
      .where(eq(clinics.id, clinic.clinicId));
    const encounterId = await clinic.fixtures.encounter({
      patientId,
      professionalId: professional.professionalId,
      specialtyId: await clinic.fixtures.specialty(),
      roomId: await clinic.fixtures.room(),
    });
    encounter = { patientId, encounterId };
  });

  afterAll(async () => {
    await rm(tempDir, { recursive: true, force: true });
    await databases.end();
  });

  function prescribe(items: CreateClinicalDocumentInput["items"]) {
    return createClinicalDocument(
      scope,
      doctor,
      { ...encounter, documentType: "PRESCRIPTION", items },
      CLIENT_META,
      documentStore,
    );
  }

  async function validationIssues(issue: Promise<unknown>): Promise<readonly string[]> {
    const error: unknown = await issue.then(
      () => null,
      (rejection: unknown) => rejection,
    );
    if (!(error instanceof ZodError)) {
      throw new Error("Expected a validation error (422)");
    }
    return error.issues.map((entry) => `${entry.path.join(".")}: ${entry.message}`);
  }

  it.each([0, 366, 2.5])("refuses a duration of %s days with 422", async (days) => {
    const issues = await validationIssues(
      prescribe([{ medication: "Loratadina 10 mg", duration: { kind: "DAYS", days } }]),
    );

    expect(issues).toEqual(["items.0.duration.days: A duração deve ser de 1 a 365 dias."]);
  });

  it("refuses a route outside the closed list with 422", async () => {
    // As `POST /api/v1/documents` receives it: an untyped JSON body.
    const body: unknown = JSON.parse(
      JSON.stringify({
        ...encounter,
        documentType: "PRESCRIPTION",
        items: [{ medication: "Loratadina 10 mg", route: "BUCAL" }],
      }),
    );
    const issues = await validationIssues(
      Promise.resolve().then(() => createClinicalDocumentSchema.parse(body)),
    );

    expect(issues).toEqual(["items.0.route: Escolha a via de administração da lista."]);
  });

  it("stores the structured route and duration and prints them in pt-BR", async () => {
    const created = await prescribe([
      {
        medication: "Loratadina 10 mg",
        route: "ORAL",
        frequency: "1x ao dia",
        duration: { kind: "DAYS", days: 7 },
      },
      { medication: "Losartana Potássica 50 mg", route: "ORAL", duration: { kind: "CONTINUOUS" } },
      {
        medication: "Dipirona Sódica 500 mg (comprimido)",
        route: "ORAL",
        duration: { kind: "AS_NEEDED" },
      },
    ]);

    const pdf = await downloadClinicalDocumentPdf(
      scope,
      doctor,
      created.id,
      CLIENT_META,
      documentStore,
    );
    const text = await extractPdfRawStreamText(pdf.bytes);
    expect(text).toContain("Via oral · Posologia: 1x ao dia · Duração: 7 dias");
    expect(text).toContain("Via oral · Uso contínuo");
    expect(text).toContain("Via oral · Se necessário");
  });

  it("issues a sertraline favorite saved without any classification as a Receita de Controle Especial", async () => {
    // A favorite written before the Portaria 344 classification existed: nothing in it says "controlled".
    await createTemplate(
      scope,
      doctor,
      {
        category: "PRESCRIPTION_ITEM",
        title: "Sertralina 50 mg",
        content: {
          item: {
            medication: "Cloridrato de Sertralina 50 mg (comprimido)",
            catalogId: "med-sertralina-50",
            dosage: "1 comprimido",
            route: "ORAL",
            frequency: "1x ao dia",
            quantity: "1 caixa (30 comprimidos)",
            duration: { kind: "DAYS", days: 30 },
          },
        },
      },
      CLIENT_META,
    );
    const [favorite] = await listTemplates(scope, doctor, { category: "PRESCRIPTION_ITEM" });
    const item =
      favorite?.content !== null && favorite !== undefined && "item" in favorite.content
        ? favorite.content.item
        : null;
    if (item === null) {
      throw new Error("Expected the saved favorite");
    }

    await prescribe([
      {
        ...item,
        route: "ORAL",
        duration: { kind: "DAYS", days: 30 },
      },
    ]);

    const listed = await listClinicalDocuments(
      scope,
      doctor,
      { encounterId: encounter.encounterId },
      CLIENT_META,
    );
    const issued = listed.find(
      (document) =>
        "payload" in document && document.payload.items?.[0]?.catalogId === "med-sertralina-50",
    );
    const payload = issued !== undefined && "payload" in issued ? issued.payload : null;
    expect(payload?.prescriptionCategory).toBe("CONTROLLED_SPECIAL");
    expect(payload?.items?.[0]?.controlled).toEqual({
      list: "C1",
      requiredForm: "RECEITA_CONTROLE_ESPECIAL",
      substanceDcb: "sertralina",
    });
  });
});
