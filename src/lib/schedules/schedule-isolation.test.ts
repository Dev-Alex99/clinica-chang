import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { professionalSchedules, scheduleBlocks } from "@/db/schema";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import {
  CalendarScheduleBlockNotFoundError,
  CalendarScheduleBlockValidationError,
  createScheduleBlock,
  deleteScheduleBlock,
  listScheduleBlocks,
} from "./schedule-blocks-service";
import {
  deleteProfessionalScheduleBlock,
  getDaySlotsGrid,
  getWeekOccupancy,
  listProfessionalSchedules,
  saveProfessionalSchedules,
  ScheduleBlockNotFoundError,
  ScheduleValidationError,
} from "./schedule-service";

const clientMeta: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-schedule-isolation",
};
const MONDAY = "2027-04-05";
const morning = { dayOfWeek: 1, startTime: "08:00", endTime: "12:00", slotDurationMinutes: 30 };

function secretaryOf(userId: string): AuthActor {
  return {
    userId,
    roles: ["SECRETARY"],
    isActive: true,
    professionalId: null,
    councilType: null,
    councilNumber: null,
  };
}

describe("working hours and agenda blocks belong to one clinic (clinica_chang_app)", () => {
  let databases: TestDatabases;
  let clinicA: TestClinic;
  let clinicB: TestClinic;
  let graphA: EncounterGraph;
  let graphB: EncounterGraph;
  let secretaryA: AuthActor;

  beforeAll(async () => {
    databases = openTestDatabases();
    clinicA = await createTestClinic(databases);
    clinicB = await createTestClinic(databases);
    graphA = await clinicA.fixtures.encounterGraph();
    graphB = await clinicB.fixtures.encounterGraph();
    secretaryA = secretaryOf(await clinicA.fixtures.user({ roles: ["SECRETARY"] }));
  });

  afterAll(async () => {
    await databases.end();
  });

  async function windowsOfB() {
    return clinicB.scope.run((tx) =>
      tx
        .select()
        .from(professionalSchedules)
        .where(eq(professionalSchedules.professionalId, graphB.professionalId)),
    );
  }

  it("shows only the clinic's professionals in its hours, day grid and week", async () => {
    const listed = await listProfessionalSchedules(clinicA.scope, secretaryA);
    expect(listed.map((window) => window.professionalId)).toEqual([graphA.professionalId]);

    const grid = await getDaySlotsGrid(clinicA.scope, secretaryA, { date: MONDAY });
    expect(grid.professionals.map((row) => row.professionalId)).toEqual([graphA.professionalId]);
    const week = await getWeekOccupancy(clinicA.scope, secretaryA, { date: MONDAY });
    expect(week.days[0]?.professionals.map((row) => row.professionalId)).toEqual([
      graphA.professionalId,
    ]);

    await expect(
      getDaySlotsGrid(clinicA.scope, secretaryA, {
        date: MONDAY,
        professionalId: graphB.professionalId,
      }),
    ).resolves.toMatchObject({ professionals: [] });
  });

  it("does not let one clinic change the hours of another clinic's professional", async () => {
    const before = await windowsOfB();

    await expect(
      saveProfessionalSchedules(
        clinicA.scope,
        secretaryA,
        { professionalId: graphB.professionalId, blocks: [morning] },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(ScheduleValidationError);
    await expect(
      deleteProfessionalScheduleBlock(clinicA.scope, secretaryA, before[0]?.id ?? "", clientMeta),
    ).rejects.toBeInstanceOf(ScheduleBlockNotFoundError);

    expect(await windowsOfB()).toEqual(before);
  });

  it("refuses a room or specialty of another clinic in the working hours", async () => {
    for (const reference of [{ roomId: graphB.roomId }, { specialtyId: graphB.specialtyId }]) {
      await expect(
        saveProfessionalSchedules(
          clinicA.scope,
          secretaryA,
          { professionalId: graphA.professionalId, blocks: [{ ...morning, ...reference }] },
          clientMeta,
        ),
      ).rejects.toBeInstanceOf(ScheduleValidationError);
    }
  });

  it("keeps holidays and blocks inside the clinic that created them", async () => {
    const secretaryB = secretaryOf(await clinicB.fixtures.user({ roles: ["SECRETARY"] }));
    const holidayOfB = await createScheduleBlock(
      clinicB.scope,
      secretaryB,
      { startDate: MONDAY, endDate: MONDAY, blockType: "HOLIDAY", reason: "Feriado municipal" },
      clientMeta,
    );

    expect(
      (await listScheduleBlocks(clinicA.scope, secretaryA)).map((block) => block.id),
    ).not.toContain(holidayOfB.id);
    const grid = await getDaySlotsGrid(clinicA.scope, secretaryA, { date: MONDAY });
    expect(grid.professionals[0]?.blockedReason ?? null).toBeNull();

    await expect(
      deleteScheduleBlock(clinicA.scope, secretaryA, holidayOfB.id, clientMeta),
    ).rejects.toBeInstanceOf(CalendarScheduleBlockNotFoundError);
    await expect(
      createScheduleBlock(
        clinicA.scope,
        secretaryA,
        {
          professionalId: graphB.professionalId,
          startDate: MONDAY,
          endDate: MONDAY,
          reason: "Férias",
        },
        clientMeta,
      ),
    ).rejects.toBeInstanceOf(CalendarScheduleBlockValidationError);

    const stillThere = await clinicB.scope.run((tx) =>
      tx
        .select({ id: scheduleBlocks.id })
        .from(scheduleBlocks)
        .where(eq(scheduleBlocks.id, holidayOfB.id)),
    );
    expect(stillThere).toHaveLength(1);
  });
});
