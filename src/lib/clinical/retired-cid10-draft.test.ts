import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cid10Codes, clinicalRecords } from "@/db/schema";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { doctorActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import { ClinicalValidationError } from "./clinical-errors";
import { updateClinicalRecord } from "./clinical-service";

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-retired-cid10",
};

/**
 * Review N6: a CID-10 code retired after a draft chose it must not block every later save of that
 * draft. Only a code the save adds must be active, and the message says when it is inactive.
 */
describe("a draft that holds a CID-10 code retired since (spec 04 review N6)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let graph: EncounterGraph;
  let doctor: AuthActor;
  // Test-only codes, inactive: the catalog sync of other files never reactivates a code it does not list.
  const suffix = randomBytes(3).toString("hex").toUpperCase();
  const heldCode = `TH${suffix}`;
  const otherRetiredCode = `TR${suffix}`;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    graph = await clinic.fixtures.encounterGraph();
    doctor = doctorActor(graph);
    await databases.owner.insert(cid10Codes).values([
      { code: heldCode, descriptionPt: "Código de teste retirado", isActive: false },
      { code: otherRetiredCode, descriptionPt: "Outro código de teste retirado", isActive: false },
    ]);
    // The draft chose the code while it was active (and holds a readable Clínica Geral form).
    await databases.owner
      .update(clinicalRecords)
      .set({
        primaryCid10Code: heldCode,
        secondaryCid10Codes: [heldCode],
        schemaVersion: "general_medicine_v2",
        specialtyPayload: { specialty: "CLINICA_GERAL", schemaVersion: 2, values: {} },
      })
      .where(eq(clinicalRecords.id, graph.clinicalRecordId));
  });

  afterAll(async () => {
    await databases.end();
  });

  it("keeps saving the draft with the code it already holds", async () => {
    const saved = await updateClinicalRecord(
      clinic.scope,
      doctor,
      graph.clinicalRecordId,
      { plan: "Retorno em 30 dias.", primaryCid10Code: heldCode, secondaryCid10Codes: [heldCode] },
      CLIENT_META,
    );

    expect(saved).toMatchObject({
      plan: "Retorno em 30 dias.",
      primaryCid10Code: heldCode,
      secondaryCid10Codes: [heldCode],
    });
  });

  it("refuses an inactive code the save adds, saying it is inactive, and an unknown one as not found", async () => {
    const save = (secondaryCid10Codes: string[]) =>
      updateClinicalRecord(
        clinic.scope,
        doctor,
        graph.clinicalRecordId,
        { primaryCid10Code: heldCode, secondaryCid10Codes },
        CLIENT_META,
      );

    await expect(save([heldCode, otherRetiredCode])).rejects.toThrow(
      new ClinicalValidationError(`Código(s) CID-10 inativo(s) no catálogo: ${otherRetiredCode}.`),
    );
    await expect(save([heldCode, `TX${suffix}`])).rejects.toThrow(
      new ClinicalValidationError(`Código(s) CID-10 não encontrado(s) no catálogo: TX${suffix}.`),
    );
  });
});
