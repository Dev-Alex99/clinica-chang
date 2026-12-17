import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lockEncounter } from "@/db/row-locks";
import { psychologyRecords } from "@/db/schema";
import type { AuthActor } from "@/lib/auth/roles";
import { RecordAlreadyExistsError } from "@/lib/http/record-already-exists";
import { fulfilledValue, inScope, raceBehindLock, rejectionReason } from "@/test/concurrency";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { TestClinic, TestDatabases } from "@/test/test-clinic";
import { createPsychologyRecord } from "./psychology-service";

const SESSION_CONTENT = {
  schemaVersion: 1,
  demandOrComplaint: "Queixa confidencial.",
  sessionEvolution: "Evolução confidencial.",
} as const;

/**
 * One psychology record per encounter (ticket 03): the first save checks under the encounter's
 * row lock, so two first saves from two tabs queue, and the second is refused with a 409
 * `PSYCHOLOGY_RECORD_EXISTS` naming the record the first one created.
 */
describe("createPsychologyRecord: two first saves of one encounter", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let psychologist: AuthActor;
  let patientId: string;
  let newEncounter: () => Promise<string>;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    const profile = await clinic.fixtures.professional({ councilType: "CRP" });
    psychologist = {
      userId: profile.userId,
      roles: ["PSYCHOLOGIST"],
      activeRole: "PSYCHOLOGIST",
      isActive: true,
      professionalId: profile.professionalId,
      councilType: "CRP",
      councilNumber: "03/TESTE",
      councilActive: true,
    };
    const specialtyId = await clinic.fixtures.specialty({ recordDomain: "PSYCHOLOGY" });
    const roomId = await clinic.fixtures.room();
    patientId = await clinic.fixtures.patient();
    newEncounter = () =>
      clinic.fixtures.encounter({
        patientId,
        professionalId: profile.professionalId,
        specialtyId,
        roomId,
      });
  });

  afterAll(async () => {
    await databases.end();
  });

  it("creates one record and refuses the racing one with the id of the record created", async () => {
    const encounterId = await newEncounter();
    const save = () => () =>
      createPsychologyRecord(clinic.scope, psychologist, patientId, {
        encounterId,
        content: SESSION_CONTENT,
      });

    const [first, second] = await raceBehindLock({
      observer: databases.owner,
      open: inScope(clinic.scope),
      hold: (tx) => lockEncounter(tx, encounterId),
      racers: [save(), save()],
    });

    expect(fulfilledValue(first)).toMatchObject({ encounterId, status: "DRAFT" });
    const rows = await databases.owner
      .select({ id: psychologyRecords.id })
      .from(psychologyRecords)
      .where(eq(psychologyRecords.encounterId, encounterId));
    expect(rows).toHaveLength(1);
    const refusal = rejectionReason(second);
    expect(refusal).toBeInstanceOf(RecordAlreadyExistsError);
    expect(refusal).toMatchObject({
      statusCode: 409,
      code: "PSYCHOLOGY_RECORD_EXISTS",
      recordId: rows[0]?.id,
    });
  });

  it("refuses a first save after the record exists the same way", async () => {
    const encounterId = await newEncounter();
    const created = await createPsychologyRecord(clinic.scope, psychologist, patientId, {
      encounterId,
      content: SESSION_CONTENT,
    });

    await expect(
      createPsychologyRecord(clinic.scope, psychologist, patientId, {
        encounterId,
        content: SESSION_CONTENT,
      }),
    ).rejects.toMatchObject({ code: "PSYCHOLOGY_RECORD_EXISTS", recordId: created.id });
  });
});
