import { escapeIdentifier, Pool } from "pg";
import type { PoolClient } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createTestClinic, openTestDatabases } from "../test-clinic";
import type { TestDatabases } from "../test-clinic";
import {
  countRowsOfClinic,
  listClinicTables,
  probeForeignRowsVisible,
  probeForeignWrites,
  probeUnscopedRows,
} from "./catalog-probes";
import { probeCrossClinicReferences } from "./reference-probes";
import type { ProbeFinding } from "./catalog-probes";
import { buildClinicGraph } from "./clinic-graph";
import type { ClinicGraph } from "./clinic-graph";

/**
 * Acceptance gate of spec 02 (ticket 10), SQL half: two clinics with a row in every clinic table,
 * probed table by table from the catalogue. A new clinic table is probed without editing this
 * file; the completeness check asks for a row in `buildClinicGraph` so its probes mean something.
 */
describe("cross-tenant isolation: SQL probes from the catalogue (clinica_chang_test)", () => {
  let databases: TestDatabases;
  let owner: Pool;
  let graphA: ClinicGraph;
  let graphB: ClinicGraph;
  let clinicTables: readonly string[];

  /** Runs `probe` in a transaction of the schema owner that is always rolled back. */
  async function inRolledBackTransaction<T>(probe: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await owner.connect();
    try {
      await client.query("BEGIN");
      return await probe(client);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  }

  function tablesOf(findings: readonly ProbeFinding[]): string[] {
    return [...new Set(findings.map((finding) => finding.table))];
  }

  beforeAll(async () => {
    databases = openTestDatabases();
    owner = new Pool({ connectionString: inject("testDatabaseUrl"), max: 2 });
    graphA = await buildClinicGraph(await createTestClinic(databases));
    graphB = await buildClinicGraph(await createTestClinic(databases));
    clinicTables = await inRolledBackTransaction((client) => listClinicTables(client));
  });

  afterAll(async () => {
    await owner.end();
    await databases.end();
  });

  it("gives each clinic a row in every clinic table, so every probe has something to find", async () => {
    const empty = await inRolledBackTransaction(async (client) => {
      const missing: string[] = [];
      for (const clinicId of [graphA.clinic.clinicId, graphB.clinic.clinicId]) {
        const counts = await countRowsOfClinic(client, clinicTables, clinicId);
        missing.push(...[...counts].filter(([, rows]) => rows === 0).map(([table]) => table));
      }
      return [...new Set(missing)];
    });

    expect(clinicTables.length).toBeGreaterThan(25);
    expect(empty, "clinic tables without a row in buildClinicGraph").toEqual([]);
  });

  it("shows clinic B's scope no row of clinic A in any table, and the reverse", async () => {
    const findings = await inRolledBackTransaction(async (client) => [
      ...(await probeForeignRowsVisible(
        client,
        clinicTables,
        graphB.clinic.clinicId,
        graphA.clinic.clinicId,
      )),
      ...(await probeForeignRowsVisible(
        client,
        clinicTables,
        graphA.clinic.clinicId,
        graphB.clinic.clinicId,
      )),
    ]);

    expect(findings).toEqual([]);
  });

  it("shows the app role no clinic row of any table without a scope", async () => {
    const findings = await inRolledBackTransaction((client) =>
      probeUnscopedRows(client, clinicTables, [graphA.clinic.clinicId, graphB.clinic.clinicId]),
    );

    expect(findings).toEqual([]);
  });

  it("refuses, in every table, an INSERT or UPDATE from clinic B's scope that names clinic A", async () => {
    const findings = await inRolledBackTransaction((client) =>
      probeForeignWrites(client, clinicTables, graphB.clinic.clinicId, graphA.clinic.clinicId),
    );

    expect(findings).toEqual([]);
  });

  it("refuses every reference between clinic tables that points at a row of another clinic", async () => {
    const findings = await inRolledBackTransaction((client) =>
      probeCrossClinicReferences(client, graphB.clinic.clinicId, graphA.clinic.clinicId),
    );

    expect(findings).toEqual([]);
  });

  it("names exactly the table whose tenant policy was dropped, for every clinic table", async () => {
    const named = new Map<string, string[]>();
    for (const table of clinicTables) {
      const findings = await inRolledBackTransaction(async (client) => {
        await client.query(`DROP POLICY tenant_isolation ON ${escapeIdentifier(table)}`);
        return [
          ...(await probeForeignRowsVisible(
            client,
            [table],
            graphB.clinic.clinicId,
            graphA.clinic.clinicId,
          )),
          ...(await probeUnscopedRows(
            client,
            [table],
            [graphA.clinic.clinicId, graphB.clinic.clinicId],
          )),
          ...(await probeForeignWrites(
            client,
            [table],
            graphB.clinic.clinicId,
            graphA.clinic.clinicId,
          )),
        ];
      });
      named.set(table, tablesOf(findings));
    }

    expect(Object.fromEntries(named)).toEqual(
      Object.fromEntries(clinicTables.map((table) => [table, [table]])),
    );
  });

  it("names nothing else when one table loses its policy", async () => {
    const findings = await inRolledBackTransaction(async (client) => {
      await client.query("DROP POLICY tenant_isolation ON patient_conditions");
      return [
        ...(await probeForeignRowsVisible(
          client,
          clinicTables,
          graphB.clinic.clinicId,
          graphA.clinic.clinicId,
        )),
        ...(await probeUnscopedRows(client, clinicTables, [
          graphA.clinic.clinicId,
          graphB.clinic.clinicId,
        ])),
        ...(await probeForeignWrites(
          client,
          clinicTables,
          graphB.clinic.clinicId,
          graphA.clinic.clinicId,
        )),
      ];
    });

    expect(tablesOf(findings)).toEqual(["patient_conditions"]);
  });

  it("probes a new clinic table declared with tenantColumn() and enable_tenant_isolation, without editing the suite", async () => {
    const outcome = await inRolledBackTransaction(async (client) => {
      await client.query(
        `CREATE TABLE isolation_probe_notes (
           id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
           clinic_id uuid NOT NULL DEFAULT app_current_clinic_id() REFERENCES clinics(id),
           patient_id uuid NOT NULL,
           loose_patient_id uuid NOT NULL CONSTRAINT isolation_probe_notes_loose REFERENCES patients(id),
           FOREIGN KEY (clinic_id, patient_id) REFERENCES patients(clinic_id, id)
         )`,
      );
      await client.query("CALL enable_tenant_isolation('isolation_probe_notes')");
      await client.query(
        "GRANT SELECT, INSERT, UPDATE, DELETE ON isolation_probe_notes TO clinica_chang_app",
      );
      for (const graph of [graphA, graphB]) {
        await client.query(
          "INSERT INTO isolation_probe_notes (clinic_id, patient_id, loose_patient_id) VALUES ($1, $2, $2)",
          [graph.clinic.clinicId, graph.ids.patientId],
        );
      }
      const tables = await listClinicTables(client);
      const isolated = await probeForeignWrites(
        client,
        tables,
        graphB.clinic.clinicId,
        graphA.clinic.clinicId,
      );
      const references = await probeCrossClinicReferences(
        client,
        graphB.clinic.clinicId,
        graphA.clinic.clinicId,
      );
      await client.query("DROP POLICY tenant_isolation ON isolation_probe_notes");
      const leaking = await probeForeignRowsVisible(
        client,
        tables,
        graphB.clinic.clinicId,
        graphA.clinic.clinicId,
      );
      return {
        probed: tables.includes("isolation_probe_notes"),
        isolated,
        references: references.map((finding) => finding.problem),
        leaking: tablesOf(leaking),
      };
    });

    expect(outcome).toEqual({
      probed: true,
      isolated: [],
      // Only the reference that skips clinic_id lets a row of B point at a patient of A.
      references: ["isolation_probe_notes_loose to patients accepted a parent of another clinic"],
      leaking: ["isolation_probe_notes"],
    });
  });
});
