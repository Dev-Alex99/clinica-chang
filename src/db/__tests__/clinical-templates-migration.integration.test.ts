import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import type { Client } from "pg";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { LEGACY_CLINIC_ID } from "@/db/clinic-id";
import * as schema from "@/db/schema";
import { createTenantScope } from "@/db/tenant-scope";
import { generateUuidV7 } from "@/db/uuid";
import { listTemplates } from "@/lib/templates/template-service";
import { doctorActor } from "@/test/test-actors";
import {
  databaseAtMigration,
  dropDatabase,
  migrateToLatest,
  migrationDatabaseUrl,
} from "@/test/migration-database";

/** Last migration before typed, shareable templates (spec 03, ticket 04). */
const BEFORE_TEMPLATES_V2_TAG = "0036_operator_invitations";
const DUMMY_HASH =
  "scrypt$N=16384,r=8,p=1$00112233445566778899aabbccddeeff$00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";

/** The favorites the documents panel saved before this ticket, one per category it offered. */
const PANEL_SAVED_TEMPLATES: ReadonlyArray<
  readonly [string, string, Readonly<Record<string, unknown>>]
> = [
  [
    "PRESCRIPTION",
    "Rinite alérgica",
    {
      title: "Receituário Médico",
      body: "",
      items: [
        {
          medication: "Budesonida 50mcg spray nasal",
          catalogId: "budesonida-50",
          controlled: null,
          usageType: "USO_EXTERNO",
          frequency: "2 jatos 1x ao dia",
          duration: "30 dias",
        },
      ],
      prescriptionCategory: "SIMPLE",
      continuousUse: false,
    },
  ],
  [
    "EXAM_REQUEST",
    "Check-up",
    { title: "Solicitação de Exames", body: "", exams: ["Hemograma", "TSH"] },
  ],
  [
    "MEDICAL_CERTIFICATE",
    "Comparecimento",
    {
      title: "Atestado Médico",
      body: "",
      certificateKind: "COMPARECIMENTO",
      daysOff: "1",
      purpose: "",
      includeCid10: false,
    },
  ],
  [
    "ULTRASOUND_REPORT",
    "Abdome normal",
    {
      title: "Laudo de Ultrassonografia",
      body: "",
      examTitle: "Ultrassonografia de Abdome Total",
      equipment: "",
      clinicalIndication: "",
      technique: "",
      findings: ["Fígado de dimensões normais."],
      impression: "Exame dentro dos limites da normalidade.",
      observations: "",
    },
  ],
];

describe("clinical templates v2 migration", () => {
  let databaseUrl: string;
  const userId = generateUuidV7();
  const professionalId = generateUuidV7();

  beforeAll(async () => {
    databaseUrl = migrationDatabaseUrl(inject("testDatabaseUrl"), "templates_v2");
    await databaseAtMigration(databaseUrl, BEFORE_TEMPLATES_V2_TAG, async (client: Client) => {
      const roomId = generateUuidV7();
      await client.query(
        `INSERT INTO users (id, email, password_hash, full_name) VALUES ($1, 'templates.doctor@clinicachang.local', $2, 'Dra. Modelos')`,
        [userId, DUMMY_HASH],
      );
      await client.query(
        `INSERT INTO rooms (id, clinic_id, code, name_pt) VALUES ($1, $2, 'CONS-TPL', 'Consultório')`,
        [roomId, LEGACY_CLINIC_ID],
      );
      await client.query(
        `INSERT INTO professionals (id, clinic_id, user_id, council_type, council_number, cbo_code, signature_title_pt, default_room_id)
         VALUES ($1, $2, $3, 'CRM', '12345', '225125', 'Médica', $4)`,
        [professionalId, LEGACY_CLINIC_ID, userId, roomId],
      );
      for (const [category, title, content] of PANEL_SAVED_TEMPLATES) {
        await client.query(
          `INSERT INTO clinical_templates (id, clinic_id, professional_id, category, title, content)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            generateUuidV7(),
            LEGACY_CLINIC_ID,
            professionalId,
            category,
            title,
            JSON.stringify(content),
          ],
        );
      }
    });
    await migrateToLatest(databaseUrl);
  }, 120_000);

  afterAll(async () => {
    await dropDatabase(databaseUrl);
  });

  it("keeps every template the panel saved personal and valid under the typed content schema", async () => {
    const pool = new Pool({
      connectionString: databaseUrl,
      max: 1,
      options: "-c role=clinica_chang_app",
    });
    try {
      const scope = createTenantScope(LEGACY_CLINIC_ID, drizzle(pool, { schema }));
      const templates = await listTemplates(scope, doctorActor({ userId, professionalId }));

      expect(templates.map((template) => template.title).sort()).toEqual(
        PANEL_SAVED_TEMPLATES.map(([, title]) => title).sort(),
      );
      for (const template of templates) {
        expect(template).toMatchObject({
          scope: "PERSONAL",
          trigger: null,
          compatible: true,
          isOwn: true,
        });
      }
    } finally {
      await pool.end();
    }
  });
});
