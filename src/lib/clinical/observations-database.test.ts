import { randomBytes } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { DatabaseError } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { examOrders, observationCodes, observations } from "@/db/schema";
import type { AuthActor } from "@/lib/auth/roles";
import { doctorActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import {
  ObservationCodeValueTypeChangeError,
  syncObservationCodes,
} from "@/db/seed-observation-codes";
import { OBSERVATION_PANEL_SEEDS } from "./lab-observation-codes";
import { OBSERVATION_CODE_SEEDS } from "./observation-codes";
import type { ObservationCodeSeed } from "./observation-codes";
import { VITAL_SIGN_CODES, VITAL_SIGN_DEFINITIONS } from "./vital-sign-codes";

const CHECK_VIOLATION = "23514";
const APPEND_ONLY_VIOLATION = "42501";

function pgErrorCode(error: unknown): string | undefined {
  const cause =
    error instanceof Error && error.cause instanceof DatabaseError ? error.cause : error;
  return cause instanceof DatabaseError ? cause.code : undefined;
}

async function rejectionCode(attempt: Promise<unknown>): Promise<string | undefined> {
  return attempt.then(
    () => undefined,
    (error: unknown) => pgErrorCode(error) ?? "not-a-database-error",
  );
}

describe("observations and the observation_codes catalog at the database (spec 04, ticket 01)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let graph: EncounterGraph;
  let doctor: AuthActor;
  const suffix = randomBytes(4).toString("hex").toUpperCase();
  const textCode = `TEST_TEXT_${suffix}`;
  const codedCode = `TEST_CODED_${suffix}`;
  const inactiveCode = `TEST_INACTIVE_${suffix}`;

  /** A consultation row of the graph's prontuário, as the app role writes it; `overrides` win. */
  function insertAsApp(overrides: Partial<typeof observations.$inferInsert>): Promise<unknown> {
    return clinic.scope.run((tx) =>
      tx.insert(observations).values({
        patientId: graph.patientId,
        encounterId: graph.encounterId,
        clinicalRecordId: graph.clinicalRecordId,
        code: "HEART_RATE",
        value: 72,
        unit: "/min",
        measuredAt: new Date(),
        source: "CONSULTATION",
        recordedByUserId: doctor.userId,
        ...overrides,
      }),
    );
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    graph = await clinic.fixtures.encounterGraph();
    doctor = doctorActor(graph);
    // Catalog rows only this suite uses: the catalog is global and curated by migrations and the bootstrap.
    await databases.owner.insert(observationCodes).values([
      { code: textCode, displayPt: "Teste texto", category: "HISTORY", valueType: "TEXT" },
      {
        code: codedCode,
        displayPt: "Teste codificado",
        category: "ALLERGY_TEST",
        valueType: "CODED",
        answers: [
          { code: "POSITIVE", labelPt: "Positivo" },
          { code: "NEGATIVE", labelPt: "Negativo" },
        ],
      },
      {
        code: inactiveCode,
        displayPt: "Teste inativo",
        category: "LAB",
        valueType: "QUANTITY",
        ucum: "mg/dL",
        isActive: false,
      },
    ]);
  });

  afterAll(async () => {
    await databases.end();
  });

  it("holds one VITAL row per vital sign definition, with its LOINC, UCUM unit and range", async () => {
    const rows = await clinic.scope.run((tx) =>
      tx
        .select({
          code: observationCodes.code,
          loinc: observationCodes.loinc,
          ucum: observationCodes.ucum,
          minPlausible: observationCodes.minPlausible,
          maxPlausible: observationCodes.maxPlausible,
          valueType: observationCodes.valueType,
          isActive: observationCodes.isActive,
        })
        .from(observationCodes)
        .where(eq(observationCodes.category, "VITAL")),
    );

    const expected = VITAL_SIGN_CODES.map((code) => ({
      code,
      loinc: VITAL_SIGN_DEFINITIONS[code].loinc,
      ucum: VITAL_SIGN_DEFINITIONS[code].ucum,
      minPlausible: VITAL_SIGN_DEFINITIONS[code].min,
      maxPlausible: VITAL_SIGN_DEFINITIONS[code].max,
      valueType: "QUANTITY",
      isActive: true,
    }));
    expect([...rows].sort((a, b) => a.code.localeCompare(b.code))).toEqual(
      expected.sort((a, b) => a.code.localeCompare(b.code)),
    );
  });

  it("ships in the bootstrap's seeds exactly the codes the migration loaded", async () => {
    const seeded = OBSERVATION_CODE_SEEDS.map((seed) => seed.code);
    const rows = await clinic.scope.run((tx) =>
      tx
        .select({
          code: observationCodes.code,
          displayPt: observationCodes.displayPt,
          decimals: observationCodes.decimals,
        })
        .from(observationCodes)
        .where(inArray(observationCodes.code, seeded)),
    );
    expect(
      Object.fromEntries(rows.map((row) => [row.code, [row.displayPt, row.decimals]])),
    ).toEqual(
      Object.fromEntries(
        OBSERVATION_CODE_SEEDS.map((seed) => [seed.code, [seed.displayPt, seed.decimals]]),
      ),
    );
  });

  it("lets the bootstrap upsert the catalog again and again, keeping a deactivated code inactive", async () => {
    const code = `TEST_SYNC_${suffix}`;
    const seed: ObservationCodeSeed = {
      code,
      loinc: null,
      displayPt: "Teste sincronizado",
      category: "LAB",
      valueType: "QUANTITY",
      ucum: "g/dL",
      decimals: 1,
      minPlausible: 1,
      maxPlausible: 25,
      answers: null,
    };
    const rowOf = async () =>
      (
        await databases.owner
          .select({ displayPt: observationCodes.displayPt, isActive: observationCodes.isActive })
          .from(observationCodes)
          .where(eq(observationCodes.code, code))
      )[0];

    expect(await syncObservationCodes(databases.owner, [seed])).toBe(1);
    expect(await rowOf()).toEqual({ displayPt: "Teste sincronizado", isActive: true });

    await databases.owner
      .update(observationCodes)
      .set({ isActive: false })
      .where(eq(observationCodes.code, code));
    await syncObservationCodes(databases.owner, [{ ...seed, displayPt: "Teste renomeado" }]);
    expect(await rowOf()).toEqual({ displayPt: "Teste renomeado", isActive: false });

    expect(await syncObservationCodes(databases.owner)).toBe(OBSERVATION_CODE_SEEDS.length);
  });

  it("writes no row when the catalog is up to date (review N5)", async () => {
    // Only the shipped rows: other files add test codes to the global catalog meanwhile.
    const codes = OBSERVATION_CODE_SEEDS.map((seed) => seed.code);
    const panels = OBSERVATION_PANEL_SEEDS.map((panel) => panel.code);
    const versions = async (): Promise<string[]> => {
      const result = await databases.owner.execute<{ version: string }>(sql`
        SELECT 'code ' || code || ' ' || xmin::text AS version FROM observation_codes WHERE code IN ${codes}
        UNION ALL SELECT 'range ' || id::text || ' ' || xmin::text FROM observation_code_reference_ranges WHERE code IN ${codes}
        UNION ALL SELECT 'panel ' || code || ' ' || xmin::text FROM observation_panels WHERE code IN ${panels}
        UNION ALL SELECT 'member ' || panel_code || ' ' || observation_code || ' ' || xmin::text
          FROM observation_panel_members WHERE panel_code IN ${panels}
        ORDER BY 1`);
      return result.rows.map((row) => row.version);
    };
    await syncObservationCodes(databases.owner);
    const before = await versions();

    await syncObservationCodes(databases.owner);

    expect(await versions()).toEqual(before);
  });

  it("refuses to change the value type of a code observations use, and lets an unused one change (review N5)", async () => {
    const used: ObservationCodeSeed = {
      code: `TEST_RETYPE_USED_${suffix}`,
      loinc: null,
      displayPt: "Teste em uso",
      category: "SCORE",
      valueType: "QUANTITY",
      ucum: "{score}",
      decimals: 0,
      minPlausible: 0,
      maxPlausible: 10,
      answers: null,
    };
    const unused: ObservationCodeSeed = {
      ...used,
      code: `TEST_RETYPE_UNUSED_${suffix}`,
      displayPt: "Teste sem uso",
    };
    await syncObservationCodes(databases.owner, [used, unused]);
    expect(
      await rejectionCode(insertAsApp({ code: used.code, value: 3, unit: "{score}" })),
    ).toBeUndefined();
    const asText = (seed: ObservationCodeSeed): ObservationCodeSeed => ({
      ...seed,
      valueType: "TEXT",
      ucum: null,
      decimals: null,
      minPlausible: null,
      maxPlausible: null,
    });

    await expect(
      syncObservationCodes(databases.owner, [asText(used), asText(unused)]),
    ).rejects.toBeInstanceOf(ObservationCodeValueTypeChangeError);
    await syncObservationCodes(databases.owner, [used, asText(unused)]);

    const rows = await databases.owner
      .select({ code: observationCodes.code, valueType: observationCodes.valueType })
      .from(observationCodes)
      .where(inArray(observationCodes.code, [used.code, unused.code]))
      .orderBy(observationCodes.code);
    expect(rows).toEqual([
      { code: unused.code, valueType: "TEXT" },
      { code: used.code, valueType: "QUANTITY" },
    ]);
  });

  it("survives two bootstraps syncing the catalog at the same time", async () => {
    const code = `TEST_RACE_${suffix}`;
    const seed: ObservationCodeSeed = {
      code,
      loinc: null,
      displayPt: "Teste concorrente",
      category: "SCORE",
      valueType: "QUANTITY",
      ucum: "{score}",
      decimals: 0,
      minPlausible: 0,
      maxPlausible: 10,
      answers: null,
    };
    const results = await Promise.allSettled([
      syncObservationCodes(databases.owner, [...OBSERVATION_CODE_SEEDS, seed]),
      syncObservationCodes(databases.owner, [...OBSERVATION_CODE_SEEDS, seed]),
    ]);
    expect(results.map((result) => result.status)).toEqual(["fulfilled", "fulfilled"]);
    const rows = await databases.owner
      .select()
      .from(observationCodes)
      .where(eq(observationCodes.code, code));
    expect(rows).toHaveLength(1);
  });

  it("accepts a value of the code's type inside its plausible range", async () => {
    expect(
      await rejectionCode(insertAsApp({ code: "TEMPERATURE", value: 36.8, unit: "Cel" })),
    ).toBeUndefined();
    expect(
      await rejectionCode(
        insertAsApp({ code: textCode, value: null, valueText: "Asma na infância", unit: "" }),
      ),
    ).toBeUndefined();
    expect(
      await rejectionCode(
        insertAsApp({ code: codedCode, value: null, valueCode: "POSITIVE", unit: "" }),
      ),
    ).toBeUndefined();
  });

  it("refuses with the app role a value outside the plausible range, of the wrong type or with an inactive code", async () => {
    expect(await rejectionCode(insertAsApp({ code: "HEART_RATE", value: 19 }))).toBe(
      CHECK_VIOLATION,
    );
    expect(await rejectionCode(insertAsApp({ code: "HEART_RATE", value: 301 }))).toBe(
      CHECK_VIOLATION,
    );
    expect(
      await rejectionCode(insertAsApp({ code: "HEART_RATE", value: null, valueText: "72" })),
    ).toBe(CHECK_VIOLATION);
    expect(await rejectionCode(insertAsApp({ code: textCode, value: 12, unit: "" }))).toBe(
      CHECK_VIOLATION,
    );
    expect(
      await rejectionCode(
        insertAsApp({ code: codedCode, value: null, valueCode: "MAYBE", unit: "" }),
      ),
    ).toBe(CHECK_VIOLATION);
    expect(await rejectionCode(insertAsApp({ code: inactiveCode, value: 90, unit: "mg/dL" }))).toBe(
      CHECK_VIOLATION,
    );
  });

  it("still corrects and retracts a value whose code was deactivated afterwards, and refuses a new one (review I5)", async () => {
    const code = `TEST_DEACTIVATED_${suffix}`;
    await databases.owner.insert(observationCodes).values({
      code,
      displayPt: "Teste desativado",
      category: "LAB",
      valueType: "QUANTITY",
      ucum: "mmol/L",
    });
    const recorded = async (
      overrides: Partial<typeof observations.$inferInsert>,
    ): Promise<string> => {
      const [row] = await clinic.scope.run((tx) =>
        tx
          .insert(observations)
          .values({
            patientId: graph.patientId,
            encounterId: graph.encounterId,
            clinicalRecordId: graph.clinicalRecordId,
            code,
            value: 9.1,
            unit: "mmol/L",
            measuredAt: new Date(),
            source: "CONSULTATION",
            recordedByUserId: doctor.userId,
            ...overrides,
          })
          .returning({ id: observations.id }),
      );
      if (row === undefined) throw new Error("observation insert returned no row");
      return row.id;
    };
    const mistyped = await recorded({});
    const other = await recorded({ value: 4.4 });
    await databases.owner
      .update(observationCodes)
      .set({ isActive: false })
      .where(eq(observationCodes.code, code));

    expect(await rejectionCode(insertAsApp({ code, value: 4.1, unit: "mmol/L" }))).toBe(
      CHECK_VIOLATION,
    );
    expect(await rejectionCode(recorded({ value: 4.1, supersedesId: mistyped }))).toBeUndefined();
    expect(await rejectionCode(recorded({ value: null, supersedesId: other }))).toBeUndefined();
  });

  it("lets a row be superseded once, only by a row of its own patient and code (review N1)", async () => {
    const [original] = await clinic.scope.run((tx) =>
      tx
        .insert(observations)
        .values({
          patientId: graph.patientId,
          encounterId: graph.encounterId,
          clinicalRecordId: graph.clinicalRecordId,
          code: "RESPIRATORY_RATE",
          value: 18,
          unit: "/min",
          measuredAt: new Date(),
          source: "CONSULTATION",
          recordedByUserId: doctor.userId,
        })
        .returning({ id: observations.id }),
    );
    if (original === undefined) throw new Error("observation insert returned no row");
    const otherPatientId = await clinic.fixtures.patient();

    expect(
      await rejectionCode(
        insertAsApp({ code: "HEART_RATE", value: 70, supersedesId: original.id }),
      ),
    ).toBe(CHECK_VIOLATION);
    expect(
      await rejectionCode(
        insertAsApp({
          patientId: otherPatientId,
          code: "RESPIRATORY_RATE",
          value: 20,
          supersedesId: original.id,
        }),
      ),
    ).toBe(CHECK_VIOLATION);
    expect(
      await rejectionCode(
        insertAsApp({ code: "RESPIRATORY_RATE", value: 20, supersedesId: original.id }),
      ),
    ).toBeUndefined();
    expect(
      await rejectionCode(
        insertAsApp({ code: "RESPIRATORY_RATE", value: 22, supersedesId: original.id }),
      ),
    ).toBe("23505");
  });

  it("refuses a row with two values, or with no value that supersedes nothing", async () => {
    expect(await rejectionCode(insertAsApp({ valueText: "setenta e dois" }))).toBe(CHECK_VIOLATION);
    expect(await rejectionCode(insertAsApp({ value: null }))).toBe(CHECK_VIOLATION);
  });

  it("refuses a row without origin or with two origins, and accepts an exam order as the only origin", async () => {
    const examOrderId = await clinic.scope.run(async (tx) => {
      const [order] = await tx
        .insert(examOrders)
        .values({
          patientId: graph.patientId,
          encounterId: graph.encounterId,
          requestedByProfessionalId: graph.professionalId,
          examName: "Hemograma completo",
        })
        .returning({ id: examOrders.id });
      if (order === undefined) {
        throw new Error("exam order fixture returned no row");
      }
      return order.id;
    });

    expect(await rejectionCode(insertAsApp({ clinicalRecordId: null }))).toBe(CHECK_VIOLATION);
    expect(await rejectionCode(insertAsApp({ examOrderId }))).toBe(CHECK_VIOLATION);
    expect(
      await rejectionCode(
        insertAsApp({ clinicalRecordId: null, examOrderId, source: "EXAM_RESULT" }),
      ),
    ).toBeUndefined();
  });

  it("keeps refusing UPDATE and DELETE to the app role", async () => {
    await insertAsApp({ code: "SPO2", value: 97, unit: "%" });
    const where = eq(observations.clinicalRecordId, graph.clinicalRecordId);

    expect(
      await rejectionCode(
        clinic.scope.run((tx) =>
          tx.update(observations).set({ qualifier: "direito" }).where(where),
        ),
      ),
    ).toBe(APPEND_ONLY_VIOLATION);
    expect(
      await rejectionCode(clinic.scope.run((tx) => tx.delete(observations).where(where))),
    ).toBe(APPEND_ONLY_VIOLATION);
  });
});
