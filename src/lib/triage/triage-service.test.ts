import { and, eq } from "drizzle-orm";
import { DatabaseError } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { auditLogs, clinics, encounters, encounterTriages, observations } from "@/db/schema";
import { AuthorizationError } from "@/lib/auth/rbac";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { ChartAccessReasonRequiredError } from "@/lib/clinical/chart-access";
import { getPatientSummary } from "@/lib/clinical/patient-summary-service";
import {
  EncounterNotFoundError,
  listEncounters,
  transitionEncounter,
} from "@/lib/encounters/encounter-service";
import { lockEncounter } from "@/db/row-locks";
import { fulfilledValue, inDatabase, inScope, raceBehindLock } from "@/test/concurrency";
import { doctorActor, secretaryActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import {
  canRecordReceptionTriage,
  getEncounterTriage,
  recordTriage,
  TriageLockedError,
  TriageNotAvailableError,
} from "./triage-service";

const CLIENT_META: RequestClientMetadata = { ipAddress: "127.0.0.1", userAgent: "vitest-triage" };
const LOCKED_VIOLATION = "42501";

function pgErrorCode(error: unknown): string | undefined {
  const cause =
    error instanceof Error && error.cause instanceof DatabaseError ? error.cause : error;
  return cause instanceof DatabaseError ? cause.code : undefined;
}

describe("Reception pre-triage (spec 03, ticket 07)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let graph: EncounterGraph;
  let doctor: AuthActor;
  let secretary: AuthActor;

  async function newEncounter(specialtyId = graph.specialtyId): Promise<string> {
    return clinic.fixtures.encounter({
      patientId: graph.patientId,
      professionalId: graph.professionalId,
      specialtyId,
      roomId: graph.roomId,
    });
  }

  async function auditActionsFor(encounterId: string): Promise<string[]> {
    const triage = await databases.owner
      .select({ id: encounterTriages.id })
      .from(encounterTriages)
      .where(eq(encounterTriages.encounterId, encounterId));
    const triageId = triage[0]?.id ?? "";
    const rows = await databases.owner
      .select({ action: auditLogs.action })
      .from(auditLogs)
      .where(
        and(eq(auditLogs.resourceType, "encounter_triage"), eq(auditLogs.resourceId, triageId)),
      )
      .orderBy(auditLogs.createdAt);
    return rows.map((row) => row.action);
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    graph = await clinic.fixtures.encounterGraph();
    doctor = doctorActor(graph);
    secretary = secretaryActor(await clinic.fixtures.user({ roles: ["SECRETARY"] }));
  });

  afterAll(async () => {
    await databases.end();
  });

  it("lets the secretary record the triage, which the doctor reads with its current values and flags", async () => {
    const encounterId = await newEncounter();

    await recordTriage(
      clinic.scope,
      secretary,
      encounterId,
      {
        chiefComplaint: "Febre há 2 dias\nTosse seca",
        vitalSigns: { bpSystolic: 150, bpDiastolic: 95, temperatureC: 38.2 },
      },
      CLIENT_META,
    );
    const { triage } = await getEncounterTriage(clinic.scope, doctor, encounterId, CLIENT_META);

    expect(triage).toMatchObject({
      encounterId,
      chiefComplaint: "Febre há 2 dias\nTosse seca",
      vitalSigns: { bpSystolic: 150, bpDiastolic: 95, temperatureC: 38.2 },
      flags: ["BP_HIGH", "FEVER"],
      lockedAt: null,
    });
    expect(await auditActionsFor(encounterId)).toEqual(["TRIAGE_RECORDED", "TRIAGE_VIEWED"]);

    const row = (await listEncounters(clinic.scope, doctor)).find(
      (item) => item.id === encounterId,
    );
    expect(row?.triage).toEqual({
      recorded: true,
      chiefComplaintPreview: "Febre há 2 dias",
      flags: ["BP_HIGH", "FEVER"],
    });
  });

  it("corrects BP with a new row that supersedes the old one, and the summary shows the new value", async () => {
    const encounterId = await newEncounter();
    const input = {
      chiefComplaint: "Cefaleia",
      vitalSigns: { bpSystolic: 160, bpDiastolic: 100, heartRate: 80 },
    };
    await recordTriage(clinic.scope, secretary, encounterId, input, CLIENT_META);
    await recordTriage(
      clinic.scope,
      secretary,
      encounterId,
      { ...input, vitalSigns: { ...input.vitalSigns, bpSystolic: 130, bpDiastolic: 85 } },
      CLIENT_META,
    );

    const systolic = await databases.owner
      .select({
        id: observations.id,
        value: observations.value,
        supersedesId: observations.supersedesId,
      })
      .from(observations)
      .where(and(eq(observations.encounterId, encounterId), eq(observations.code, "BP_SYSTOLIC")))
      .orderBy(observations.createdAt);
    expect(systolic.map((row) => row.value)).toEqual([160, 130]);
    expect(systolic[1]?.supersedesId).toBe(systolic[0]?.id);
    const heartRates = await databases.owner
      .select({ id: observations.id })
      .from(observations)
      .where(and(eq(observations.encounterId, encounterId), eq(observations.code, "HEART_RATE")));
    expect(heartRates).toHaveLength(1);
    expect(await auditActionsFor(encounterId)).toEqual(["TRIAGE_RECORDED", "TRIAGE_UPDATED"]);

    const summary = await getPatientSummary(clinic.scope, doctor, graph.patientId, { encounterId });
    expect(summary.visit?.triage).toMatchObject({ chiefComplaint: "Cefaleia", flags: [] });
    expect(summary.medical?.lastVitals.find((vital) => vital.code === "BP_SYSTOLIC")).toMatchObject(
      {
        value: 130,
        source: "TRIAGE",
      },
    );
  });

  it("locks the triage when the consultation starts: the service answers 409 and the trigger refuses even the owner", async () => {
    const encounterId = await newEncounter();
    await recordTriage(
      clinic.scope,
      secretary,
      encounterId,
      { chiefComplaint: "Dor lombar" },
      CLIENT_META,
    );
    const called = await transitionEncounter(
      clinic.scope,
      doctor,
      encounterId,
      { targetStatus: "CALLED", version: 1 },
      CLIENT_META,
    );
    await transitionEncounter(
      clinic.scope,
      doctor,
      encounterId,
      { targetStatus: "IN_PROGRESS", version: called.version },
      CLIENT_META,
    );

    const { triage } = await getEncounterTriage(clinic.scope, doctor, encounterId, CLIENT_META);
    expect(triage?.lockedAt).not.toBeNull();
    await expect(
      recordTriage(
        clinic.scope,
        doctor,
        encounterId,
        { chiefComplaint: "Outra coisa" },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(TriageLockedError);
    const ownerUpdate = databases.owner
      .update(encounterTriages)
      .set({ chiefComplaint: "Alterado" })
      .where(eq(encounterTriages.encounterId, encounterId));
    expect(await ownerUpdate.then(() => "updated", pgErrorCode)).toBe(LOCKED_VIOLATION);
  });

  it("treats a started encounter's triage as chart (ADR 0003): only the assigned doctor or a grant reads it", async () => {
    const encounterId = await newEncounter();
    await recordTriage(
      clinic.scope,
      secretary,
      encounterId,
      { chiefComplaint: "Cefaleia" },
      CLIENT_META,
    );
    const called = await transitionEncounter(
      clinic.scope,
      doctor,
      encounterId,
      { targetStatus: "CALLED", version: 1 },
      CLIENT_META,
    );
    await transitionEncounter(
      clinic.scope,
      doctor,
      encounterId,
      { targetStatus: "IN_PROGRESS", version: called.version },
      CLIENT_META,
    );
    const otherDoctor = doctorActor(await clinic.fixtures.professional());

    const { triage } = await getEncounterTriage(clinic.scope, doctor, encounterId, CLIENT_META);
    expect(triage?.chiefComplaint).toBe("Cefaleia");
    await expect(
      getEncounterTriage(clinic.scope, secretary, encounterId, CLIENT_META),
    ).rejects.toBeInstanceOf(ChartAccessReasonRequiredError);
    await expect(
      getEncounterTriage(clinic.scope, otherDoctor, encounterId, CLIENT_META),
    ).rejects.toBeInstanceOf(ChartAccessReasonRequiredError);
    const [viewed] = await databases.owner
      .select({ metadata: auditLogs.metadata })
      .from(auditLogs)
      .where(
        and(eq(auditLogs.action, "TRIAGE_VIEWED"), eq(auditLogs.resourceId, triage?.id ?? "")),
      );
    expect(viewed?.metadata).toMatchObject({ encounterId, accessBasis: "ASSIGNED_ENCOUNTER" });
  });

  it("keeps a waiting encounter checked in on another day outside the reception window", async () => {
    const encounterId = await newEncounter();
    await databases.owner
      .update(encounters)
      .set({ checkedInAt: new Date(Date.now() - 2 * 24 * 60 * 60 * 1000) })
      .where(eq(encounters.id, encounterId));

    await expect(
      recordTriage(clinic.scope, secretary, encounterId, { chiefComplaint: "Tosse" }, CLIENT_META),
    ).rejects.toBeInstanceOf(ChartAccessReasonRequiredError);
    await expect(
      getEncounterTriage(clinic.scope, secretary, encounterId, CLIENT_META),
    ).rejects.toBeInstanceOf(ChartAccessReasonRequiredError);
  });

  it("answers 422 TRIAGE_NOT_AVAILABLE for a Psychology encounter, whose queue row has no triage", async () => {
    const psychologySpecialtyId = await clinic.fixtures.specialty({ recordDomain: "PSYCHOLOGY" });
    const encounterId = await newEncounter(psychologySpecialtyId);

    const attempt = recordTriage(
      clinic.scope,
      secretary,
      encounterId,
      { chiefComplaint: "Ansiedade" },
      CLIENT_META,
    );

    await expect(attempt).rejects.toBeInstanceOf(TriageNotAvailableError);
    await expect(attempt).rejects.toMatchObject({
      statusCode: 422,
      code: "TRIAGE_NOT_AVAILABLE",
      userMessagePtBr: "A triagem não se aplica a atendimentos de Psicologia.",
    });
    const row = (await listEncounters(clinic.scope, secretary)).find(
      (item) => item.id === encounterId,
    );
    expect(row?.triage).toBeNull();
  });

  it("refuses the secretary with 403 when the clinic disabled reception pre-triage, but not the doctor", async () => {
    const other = await createTestClinic(databases);
    const otherGraph = await other.fixtures.encounterGraph();
    const otherSecretary = secretaryActor(await other.fixtures.user({ roles: ["SECRETARY"] }));
    await databases.owner
      .update(clinics)
      .set({ receptionPreTriageEnabled: false })
      .where(eq(clinics.id, other.clinicId));

    expect(await canRecordReceptionTriage(other.scope, otherSecretary)).toBe(false);
    const refused = recordTriage(
      other.scope,
      otherSecretary,
      otherGraph.encounterId,
      { chiefComplaint: "Tosse" },
      CLIENT_META,
    );
    await expect(refused).rejects.toBeInstanceOf(AuthorizationError);
    await expect(refused).rejects.toMatchObject({
      statusCode: 403,
      userMessagePtBr: "A triagem pela recepção está desativada nesta clínica.",
    });
    await expect(
      recordTriage(
        other.scope,
        doctorActor(otherGraph),
        otherGraph.encounterId,
        { chiefComplaint: "Tosse" },
        CLIENT_META,
      ),
    ).resolves.toMatchObject({ chiefComplaint: "Tosse" });
    expect(await canRecordReceptionTriage(clinic.scope, secretary)).toBe(true);
  });

  it("validates the chief complaint length and keeps the triage of clinic A invisible from clinic B", async () => {
    const encounterId = await newEncounter();
    await expect(
      recordTriage(clinic.scope, secretary, encounterId, { chiefComplaint: "   " }, CLIENT_META),
    ).rejects.toThrow("Informe o motivo da consulta.");
    await recordTriage(
      clinic.scope,
      secretary,
      encounterId,
      { chiefComplaint: "Tontura" },
      CLIENT_META,
    );

    const clinicB = await createTestClinic(databases);
    const graphB = await clinicB.fixtures.encounterGraph();
    await expect(
      getEncounterTriage(clinicB.scope, doctorActor(graphB), encounterId, CLIENT_META),
    ).rejects.toBeInstanceOf(EncounterNotFoundError);
    await expect(
      recordTriage(
        clinicB.scope,
        doctorActor(graphB),
        encounterId,
        { chiefComplaint: "Invasão" },
        CLIENT_META,
      ),
    ).rejects.toBeInstanceOf(EncounterNotFoundError);
  });

  it("turns a first save that races another first save into an update, never a 500", async () => {
    const encounterId = await newEncounter();

    const [racingSave] = await raceBehindLock({
      observer: databases.owner,
      open: inDatabase(databases.owner),
      // What another first save does, held open: lock the encounter and insert its triage.
      hold: async (tx) => {
        await tx
          .select({ id: encounters.id })
          .from(encounters)
          .where(eq(encounters.id, encounterId))
          .for("update");
        await tx.insert(encounterTriages).values({
          clinicId: clinic.clinicId,
          encounterId,
          patientId: graph.patientId,
          chiefComplaint: "Febre",
          recordedByUserId: secretary.userId,
        });
      },
      racers: [
        () =>
          recordTriage(
            clinic.scope,
            doctor,
            encounterId,
            { chiefComplaint: "Febre alta", vitalSigns: { heartRate: 96 } },
            CLIENT_META,
          ),
      ],
    });

    expect(fulfilledValue(racingSave)).toMatchObject({ chiefComplaint: "Febre alta" });
    expect(await auditActionsFor(encounterId)).toEqual(["TRIAGE_UPDATED"]);
  });

  describe("racing the start of the consultation (review I3: one lock order, encounter first)", () => {
    async function calledEncounter(): Promise<{ encounterId: string; version: number }> {
      const encounterId = await newEncounter();
      const called = await transitionEncounter(
        clinic.scope,
        doctor,
        encounterId,
        { targetStatus: "CALLED", version: 1 },
        CLIENT_META,
      );
      return { encounterId, version: called.version };
    }

    function start(encounterId: string, version: number): Promise<unknown> {
      return transitionEncounter(
        clinic.scope,
        doctor,
        encounterId,
        { targetStatus: "IN_PROGRESS", version },
        CLIENT_META,
      ).then(
        (encounter) => encounter.status,
        (error: unknown) => error,
      );
    }

    function save(encounterId: string, chiefComplaint: string): Promise<unknown> {
      return recordTriage(
        clinic.scope,
        secretary,
        encounterId,
        { chiefComplaint, vitalSigns: { temperatureC: 38.5 } },
        CLIENT_META,
      ).then(
        () => "saved",
        (error: unknown) => error,
      );
    }

    async function lockedAtOf(encounterId: string): Promise<Date | null | undefined> {
      const [row] = await databases.owner
        .select({ lockedAt: encounterTriages.lockedAt })
        .from(encounterTriages)
        .where(eq(encounterTriages.encounterId, encounterId));
      return row?.lockedAt;
    }

    it("answers 409 to a save of an existing triage racing Iniciar, never a deadlock", async () => {
      const { encounterId, version } = await calledEncounter();
      await recordTriage(
        clinic.scope,
        secretary,
        encounterId,
        { chiefComplaint: "Dor de garganta" },
        CLIENT_META,
      );
      const [started, saved] = await raceBehindLock({
        observer: databases.owner,
        open: inDatabase(databases.owner),
        // Holds the triage row, so the start and the save both queue before either proceeds.
        hold: (tx) =>
          tx
            .select({ id: encounterTriages.id })
            .from(encounterTriages)
            .where(eq(encounterTriages.encounterId, encounterId))
            .for("update"),
        racers: [
          () => start(encounterId, version),
          () => save(encounterId, "Dor de garganta forte"),
        ],
      });

      expect(fulfilledValue(started)).toBe("IN_PROGRESS");
      expect(fulfilledValue(saved)).toBeInstanceOf(TriageLockedError);
      expect(await lockedAtOf(encounterId)).toBeInstanceOf(Date);
    });

    it("locks a first triage saved while Iniciar waited for it", async () => {
      const { encounterId, version } = await calledEncounter();
      const [saved, started] = await raceBehindLock({
        observer: databases.owner,
        open: inScope(clinic.scope),
        // Holds the encounter, so the first save queues first and Iniciar right behind it.
        hold: (tx) => lockEncounter(tx, encounterId),
        racers: [() => save(encounterId, "Febre"), () => start(encounterId, version)],
      });

      expect(fulfilledValue(saved)).toBe("saved");
      expect(fulfilledValue(started)).toBe("IN_PROGRESS");
      expect(await lockedAtOf(encounterId)).toBeInstanceOf(Date);
    });
  });

  it("stores a weight of more than two decimals rounded, so saving it again adds no row (review N12)", async () => {
    const encounterId = await newEncounter();
    const input = {
      chiefComplaint: "Febre",
      vitalSigns: { weightKg: 3.455, temperatureC: 38.004 },
    };

    const first = await recordTriage(clinic.scope, secretary, encounterId, input, CLIENT_META);
    await recordTriage(clinic.scope, secretary, encounterId, input, CLIENT_META);

    expect(first.vitalSigns).toEqual({ weightKg: 3.46, temperatureC: 38 });
    const rows = await databases.owner
      .select({ code: observations.code, value: observations.value })
      .from(observations)
      .where(eq(observations.encounterId, encounterId))
      .orderBy(observations.code);
    expect(rows).toEqual([
      { code: "TEMPERATURE", value: 38 },
      { code: "WEIGHT", value: 3.46 },
    ]);
  });

  it("removes a value cleared in the form with a retraction row, so the triage no longer shows it", async () => {
    const encounterId = await newEncounter();
    await recordTriage(
      clinic.scope,
      secretary,
      encounterId,
      { chiefComplaint: "Tontura", vitalSigns: { bpSystolic: 85, heartRate: 110 } },
      CLIENT_META,
    );

    const updated = await recordTriage(
      clinic.scope,
      secretary,
      encounterId,
      { chiefComplaint: "Tontura", vitalSigns: { bpSystolic: 85 } },
      CLIENT_META,
    );

    expect(updated.vitalSigns).toEqual({ bpSystolic: 85 });
    expect(updated.flags).toEqual(["BP_LOW"]);
    const heartRates = await databases.owner
      .select({
        id: observations.id,
        value: observations.value,
        supersedesId: observations.supersedesId,
      })
      .from(observations)
      .where(and(eq(observations.encounterId, encounterId), eq(observations.code, "HEART_RATE")))
      .orderBy(observations.createdAt);
    expect(heartRates.map((row) => row.value)).toEqual([110, null]);
    expect(heartRates[1]?.supersedesId).toBe(heartRates[0]?.id);
    const row = (await listEncounters(clinic.scope, doctor)).find(
      (item) => item.id === encounterId,
    );
    expect(row?.triage?.flags).toEqual(["BP_LOW"]);
    // The summary falls back to the patient's previous heart rate (96, from the racing save above).
    const summary = await getPatientSummary(clinic.scope, doctor, graph.patientId, { encounterId });
    expect(summary.medical?.lastVitals.find((vital) => vital.code === "HEART_RATE")?.value).toBe(
      96,
    );

    const complaintOnly = await recordTriage(
      clinic.scope,
      secretary,
      encounterId,
      { chiefComplaint: "Tontura ao levantar" },
      CLIENT_META,
    );
    expect(complaintOnly.vitalSigns).toEqual({ bpSystolic: 85 });
  });
});
