import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TenantScope } from "@/db/tenant-scope";
import type { AuthActor } from "@/lib/auth/roles";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestDatabases } from "@/test/test-clinic";
import {
  createPsychologyRecord,
  signPsychologyRecord,
  updatePsychologyRecord,
} from "./psychology-service";
import { PsychologyRecordIncompleteError } from "./psychology-sign-rules";

/** The HTTP status a rejection maps to; a plain error would be a 500. */
function statusOf(result: PromiseSettledResult<unknown>): number {
  if (result.status === "fulfilled") {
    return 200;
  }
  const reason: unknown = result.reason;
  if (
    typeof reason === "object" &&
    reason !== null &&
    "statusCode" in reason &&
    typeof reason.statusCode === "number"
  ) {
    return reason.statusCode;
  }
  return 500;
}

describe("psychology records: required fields are enforced only at signing", () => {
  let databases: TestDatabases;
  let scope: TenantScope;
  let psychologist: AuthActor;
  let newEncounter: () => Promise<{ readonly encounterId: string; readonly patientId: string }>;

  beforeAll(async () => {
    databases = openTestDatabases();
    const clinic = await createTestClinic(databases);
    scope = clinic.scope;
    const { fixtures } = clinic;
    const professional = await fixtures.professional({ councilType: "CRP" });
    psychologist = {
      userId: professional.userId,
      roles: ["PSYCHOLOGIST"],
      activeRole: "PSYCHOLOGIST",
      isActive: true,
      professionalId: professional.professionalId,
      councilType: "CRP",
      councilNumber: "CRP-TESTE",
      councilActive: true,
    };
    const specialtyId = await fixtures.specialty({ recordDomain: "PSYCHOLOGY" });
    const roomId = await fixtures.room();
    newEncounter = async () => {
      const patientId = await fixtures.patient();
      const encounterId = await fixtures.encounter({
        patientId,
        professionalId: professional.professionalId,
        specialtyId,
        roomId,
      });
      return { encounterId, patientId };
    };
  });

  afterAll(async () => {
    await databases.end();
  });

  async function draftWithDemandOnly() {
    const { encounterId, patientId } = await newEncounter();
    return createPsychologyRecord(scope, psychologist, patientId, {
      encounterId,
      content: { schemaVersion: 1, demandOrComplaint: "Ansiedade.", sessionEvolution: "" },
    });
  }

  it("saves a draft with only the demand and refuses to sign it, naming only the evolution", async () => {
    const draft = await draftWithDemandOnly();
    expect(draft.status).toBe("DRAFT");
    expect(draft.content.sessionEvolution).toBe("");

    const refusal = signPsychologyRecord(scope, psychologist, draft.id);
    await expect(refusal).rejects.toBeInstanceOf(PsychologyRecordIncompleteError);
    await expect(refusal).rejects.toMatchObject({
      statusCode: 422,
      userMessagePtBr: "Para assinar, preencha: Evolução da sessão.",
    });
  });

  it("signs once both required fields are filled", async () => {
    const draft = await draftWithDemandOnly();
    await updatePsychologyRecord(scope, psychologist, draft.id, {
      content: { schemaVersion: 1, demandOrComplaint: "Ansiedade.", sessionEvolution: "Acolhida." },
    });

    const signed = await signPsychologyRecord(scope, psychologist, draft.id);
    expect(signed.status).toBe("SIGNED");
  });

  it("never answers 500 when signing races the edit that completes the draft", async () => {
    const draft = await draftWithDemandOnly();

    const results = await Promise.allSettled([
      updatePsychologyRecord(scope, psychologist, draft.id, {
        content: {
          schemaVersion: 1,
          demandOrComplaint: "Ansiedade.",
          sessionEvolution: "Acolhida.",
        },
      }),
      signPsychologyRecord(scope, psychologist, draft.id),
    ]);

    for (const result of results) {
      expect([200, 409, 422]).toContain(statusOf(result));
    }
  });

  it("never answers 500 when two signatures of a complete draft race", async () => {
    const draft = await draftWithDemandOnly();
    await updatePsychologyRecord(scope, psychologist, draft.id, {
      content: { schemaVersion: 1, demandOrComplaint: "Ansiedade.", sessionEvolution: "Acolhida." },
    });

    const results = await Promise.allSettled([
      signPsychologyRecord(scope, psychologist, draft.id),
      signPsychologyRecord(scope, psychologist, draft.id),
    ]);

    expect(results.map(statusOf).sort()).toEqual([200, 409]);
  });
});
