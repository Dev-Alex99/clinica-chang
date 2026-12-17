import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { psychologyRecords } from "@/db/schema";
import type { TenantScope } from "@/db/tenant-scope";
import type { AuthActor } from "@/lib/auth/roles";
import { fulfilledValue, inDatabase, raceBehindLock, rejectionReason } from "@/test/concurrency";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestDatabases } from "@/test/test-clinic";
import { PsychologyRecordConflictError } from "./psychology-errors";
import {
  createPsychologyRecord,
  signPsychologyRecord,
  updatePsychologyRecord,
} from "./psychology-service";

const COMPLETE = {
  schemaVersion: 1,
  demandOrComplaint: "Ansiedade.",
  sessionEvolution: "Acolhida.",
} as const;

/**
 * Ticket fiabilidad/02: the psychologist signs the version she reviewed. A save from another tab
 * after it is refused with 409 instead of being signed.
 */
describe("signPsychologyRecord with the expected version", () => {
  let databases: TestDatabases;
  let scope: TenantScope;
  let psychologist: AuthActor;
  let newDraft: () => ReturnType<typeof createPsychologyRecord>;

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
    newDraft = async () => {
      const patientId = await fixtures.patient();
      const encounterId = await fixtures.encounter({
        patientId,
        professionalId: professional.professionalId,
        specialtyId,
        roomId,
      });
      return createPsychologyRecord(scope, psychologist, patientId, {
        encounterId,
        content: COMPLETE,
      });
    };
  });

  afterAll(async () => {
    await databases.end();
  });

  async function statusOf(recordId: string) {
    const [row] = await databases.owner
      .select({ status: psychologyRecords.status })
      .from(psychologyRecords)
      .where(eq(psychologyRecords.id, recordId));
    return row?.status;
  }

  it("signs when the record is still the version the psychologist reviewed", async () => {
    const draft = await newDraft();

    const signed = await signPsychologyRecord(scope, psychologist, draft.id, undefined, {
      expectedUpdatedAt: draft.updatedAt.toISOString(),
    });

    expect(signed.status).toBe("SIGNED");
  });

  it("refuses with 409 when another tab saved after the reviewed version", async () => {
    const draft = await newDraft();
    await updatePsychologyRecord(scope, psychologist, draft.id, {
      content: { ...COMPLETE, sessionEvolution: "Texto de outra aba." },
    });

    const refusal = signPsychologyRecord(scope, psychologist, draft.id, undefined, {
      expectedUpdatedAt: draft.updatedAt.toISOString(),
    });

    await expect(refusal).rejects.toBeInstanceOf(PsychologyRecordConflictError);
    await expect(refusal).rejects.toMatchObject({
      statusCode: 409,
      userMessagePtBr: expect.stringContaining("não foi assinado"),
    });
    expect(await statusOf(draft.id)).toBe("DRAFT");
  });

  it("never signs the text of a save that races the signature", async () => {
    const draft = await newDraft();

    const [signature] = await raceBehindLock({
      observer: databases.owner,
      open: inDatabase(databases.owner),
      hold: (tx) =>
        tx
          .update(psychologyRecords)
          .set({ updatedAt: new Date() })
          .where(eq(psychologyRecords.id, draft.id)),
      racers: [
        () =>
          signPsychologyRecord(scope, psychologist, draft.id, undefined, {
            expectedUpdatedAt: draft.updatedAt.toISOString(),
          }),
      ],
    });

    expect(rejectionReason(signature)).toBeInstanceOf(PsychologyRecordConflictError);
    expect(await statusOf(draft.id)).toBe("DRAFT");
  });

  it("signs once when two signatures of the reviewed version race", async () => {
    const draft = await newDraft();
    const sign = () =>
      signPsychologyRecord(scope, psychologist, draft.id, undefined, {
        expectedUpdatedAt: draft.updatedAt.toISOString(),
      });

    const [first, second] = await raceBehindLock({
      observer: databases.owner,
      open: inDatabase(databases.owner),
      hold: (tx) =>
        tx.select().from(psychologyRecords).where(eq(psychologyRecords.id, draft.id)).for("update"),
      racers: [sign, sign],
    });

    expect(fulfilledValue(first)).toMatchObject({ status: "SIGNED" });
    expect(rejectionReason(second)).toMatchObject({ statusCode: 409 });
  });
});
