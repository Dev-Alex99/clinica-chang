import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { observations, patients, specialties } from "@/db/schema";
import { generateUuidV7 } from "@/db/uuid";
import type { AuthActor } from "@/lib/auth/roles";
import type { RequestClientMetadata } from "@/lib/auth/session";
import { doctorActor } from "@/test/test-actors";
import { createTestClinic, openTestDatabases } from "@/test/test-clinic";
import type { EncounterGraph, TestClinic, TestDatabases } from "@/test/test-clinic";
import { createClinicalRecord, signClinicalRecord } from "../../clinical-service";
import { ultrasoundExamDefinition } from "../exam-catalog";
import type { UltrasoundExamDefinition } from "../exam-definition";
import { newUltrasoundReportValues } from "../report-payload";
import { computeFormulas } from "../report-evaluation";
import { ABDOMEN_TOTAL_V2 } from "./abdomen-total-v2";
import { ABDOMEN_UPPER_V1 } from "./abdomen-upper-v1";
import { CERVICAL_V1 } from "./cervical-v1";
import { PELVIC_TRANSABDOMINAL_V1 } from "./pelvic-transabdominal-v1";
import { PELVIC_TRANSVAGINAL_V1 } from "./pelvic-transvaginal-v1";
import { PROSTATE_ABDOMINAL_V1 } from "./prostate-abdominal-v1";
import { PROSTATE_TRANSRECTAL_V1 } from "./prostate-transrectal-v1";
import { SCROTAL_V1 } from "./scrotal-v1";
import { SOFT_TISSUE_V1 } from "./soft-tissue-v1";
import { URINARY_TRACT_V1 } from "./urinary-tract-v1";

/**
 * Ticket 15 (spec 04, D8): the general exams of the ultrasound catalogue. For each definition a
 * normal report — the normal phrases and impression the engine starts with, plus typical values —
 * is signed, and the observations it projects and the volumes it computes are checked against
 * values worked out by hand (ellipsoid: length × width × depth × 0.523, rounded to 0.1 mL).
 */

const CLIENT_META: RequestClientMetadata = {
  ipAddress: "127.0.0.1",
  userAgent: "vitest-usg-catalog-general",
};

type Value = readonly [measurementId: string, item: number | null, value: number];
type Projected = { code: string; value: number | null; unit: string; qualifier: string | null };

interface NormalCase {
  readonly definition: UltrasoundExamDefinition;
  readonly groupItems?: Readonly<Record<string, number>>;
  readonly values: readonly Value[];
  readonly observations: readonly Projected[];
  /** Computed formulas by `formulaId#item`. */
  readonly formulas: Readonly<Record<string, number>>;
}

const obs = (
  code: string,
  value: number,
  unit: string,
  qualifier: string | null = null,
): Projected => ({
  code,
  value,
  unit,
  qualifier,
});

const UPPER_ABDOMEN_VALUES: readonly Value[] = [
  ["liver_length", null, 14],
  ["portal_vein_diameter", null, 10],
  ["gallbladder_wall_thickness", null, 2],
  ["common_bile_duct_diameter", null, 4],
  ["spleen_length", null, 10.5],
];
const UPPER_ABDOMEN_OBSERVATIONS: readonly Projected[] = [
  obs("USG_LIVER_LENGTH", 14, "cm"),
  obs("USG_PORTAL_VEIN_DIAMETER", 10, "mm"),
  obs("USG_GALLBLADDER_WALL_THICKNESS", 2, "mm"),
  obs("USG_COMMON_BILE_DUCT_DIAMETER", 4, "mm"),
  obs("USG_SPLEEN_LENGTH", 10.5, "cm"),
];
const KIDNEY_VALUES: readonly Value[] = [
  ["right_kidney_length", null, 10.8],
  ["left_kidney_length", null, 11],
  ["right_kidney_parenchyma", null, 1.5],
  ["left_kidney_parenchyma", null, 1.6],
];
const KIDNEY_OBSERVATIONS: readonly Projected[] = [
  obs("USG_KIDNEY_LENGTH", 10.8, "cm", "Rim direito"),
  obs("USG_KIDNEY_LENGTH", 11, "cm", "Rim esquerdo"),
  obs("USG_KIDNEY_PARENCHYMA_THICKNESS", 1.5, "cm", "Rim direito"),
  obs("USG_KIDNEY_PARENCHYMA_THICKNESS", 1.6, "cm", "Rim esquerdo"),
];
const POST_VOID_VALUES: readonly Value[] = [
  ["post_void_bladder_length", null, 4],
  ["post_void_bladder_width", null, 3],
  ["post_void_bladder_depth", null, 2],
];
const POST_VOID_OBSERVATIONS: readonly Projected[] = [
  obs("USG_BLADDER_LENGTH", 4, "cm", "Pós-miccional"),
  obs("USG_BLADDER_WIDTH", 3, "cm", "Pós-miccional"),
  obs("USG_BLADDER_DEPTH", 2, "cm", "Pós-miccional"),
];
const PELVIC_VALUES: readonly Value[] = [
  ["uterus_length", null, 7.5],
  ["uterus_width", null, 4.5],
  ["uterus_depth", null, 3.5],
  ["endometrium_thickness", null, 8],
  ["right_ovary_length", null, 3],
  ["right_ovary_width", null, 2],
  ["right_ovary_depth", null, 1.5],
  ["left_ovary_length", null, 3.2],
  ["left_ovary_width", null, 2.1],
  ["left_ovary_depth", null, 1.6],
];
const PELVIC_OBSERVATIONS: readonly Projected[] = [
  obs("USG_UTERUS_LENGTH", 7.5, "cm"),
  obs("USG_UTERUS_WIDTH", 4.5, "cm"),
  obs("USG_UTERUS_DEPTH", 3.5, "cm"),
  obs("USG_ENDOMETRIUM_THICKNESS", 8, "mm"),
  obs("USG_OVARY_LENGTH", 3, "cm", "Ovário direito"),
  obs("USG_OVARY_WIDTH", 2, "cm", "Ovário direito"),
  obs("USG_OVARY_DEPTH", 1.5, "cm", "Ovário direito"),
  obs("USG_OVARY_LENGTH", 3.2, "cm", "Ovário esquerdo"),
  obs("USG_OVARY_WIDTH", 2.1, "cm", "Ovário esquerdo"),
  obs("USG_OVARY_DEPTH", 1.6, "cm", "Ovário esquerdo"),
];
// 7.5 × 4.5 × 3.5 × 0.523 = 61.78; 3 × 2 × 1.5 × 0.523 = 4.71; 3.2 × 2.1 × 1.6 × 0.523 = 5.62.
const PELVIC_FORMULAS = {
  "uterus_volume#null": 61.8,
  "right_ovary_volume#null": 4.7,
  "left_ovary_volume#null": 5.6,
};
const PROSTATE_VALUES: readonly Value[] = [
  ["prostate_length", null, 4],
  ["prostate_width", null, 4.5],
  ["prostate_depth", null, 3.5],
];
const PROSTATE_OBSERVATIONS: readonly Projected[] = [
  obs("USG_PROSTATE_LENGTH", 4, "cm"),
  obs("USG_PROSTATE_WIDTH", 4.5, "cm"),
  obs("USG_PROSTATE_DEPTH", 3.5, "cm"),
];

const CASES: readonly NormalCase[] = [
  {
    definition: ABDOMEN_TOTAL_V2,
    values: [...UPPER_ABDOMEN_VALUES, ...KIDNEY_VALUES, ["aorta_diameter", null, 1.8]],
    observations: [
      ...UPPER_ABDOMEN_OBSERVATIONS,
      ...KIDNEY_OBSERVATIONS,
      obs("USG_ABDOMINAL_AORTA_DIAMETER", 1.8, "cm"),
    ],
    formulas: {},
  },
  {
    definition: ABDOMEN_UPPER_V1,
    values: UPPER_ABDOMEN_VALUES,
    observations: UPPER_ABDOMEN_OBSERVATIONS,
    formulas: {},
  },
  {
    definition: URINARY_TRACT_V1,
    values: [
      ...KIDNEY_VALUES,
      ["bladder_wall_thickness", null, 3],
      ["pre_void_bladder_length", null, 10],
      ["pre_void_bladder_width", null, 8],
      ["pre_void_bladder_depth", null, 6],
      ...POST_VOID_VALUES,
    ],
    observations: [
      ...KIDNEY_OBSERVATIONS,
      obs("USG_BLADDER_WALL_THICKNESS", 3, "mm"),
      obs("USG_BLADDER_LENGTH", 10, "cm", "Pré-miccional"),
      obs("USG_BLADDER_WIDTH", 8, "cm", "Pré-miccional"),
      obs("USG_BLADDER_DEPTH", 6, "cm", "Pré-miccional"),
      ...POST_VOID_OBSERVATIONS,
    ],
    // 10 × 8 × 6 × 0.523 = 251.04; 4 × 3 × 2 × 0.523 = 12.55.
    formulas: { "pre_void_bladder_volume#null": 251, "post_void_residual#null": 12.6 },
  },
  {
    definition: PELVIC_TRANSABDOMINAL_V1,
    values: PELVIC_VALUES,
    observations: PELVIC_OBSERVATIONS,
    formulas: PELVIC_FORMULAS,
  },
  {
    definition: PELVIC_TRANSVAGINAL_V1,
    values: PELVIC_VALUES,
    observations: PELVIC_OBSERVATIONS,
    formulas: PELVIC_FORMULAS,
  },
  {
    definition: PROSTATE_ABDOMINAL_V1,
    values: [...PROSTATE_VALUES, ...POST_VOID_VALUES],
    observations: [...PROSTATE_OBSERVATIONS, ...POST_VOID_OBSERVATIONS],
    // 4 × 4.5 × 3.5 × 0.523 = 32.95.
    formulas: { "prostate_volume#null": 32.9, "post_void_residual#null": 12.6 },
  },
  {
    definition: PROSTATE_TRANSRECTAL_V1,
    values: PROSTATE_VALUES,
    observations: PROSTATE_OBSERVATIONS,
    formulas: { "prostate_volume#null": 32.9 },
  },
  {
    definition: SCROTAL_V1,
    values: [
      ["right_testis_length", null, 4.2],
      ["right_testis_width", null, 2.8],
      ["right_testis_depth", null, 2.5],
      ["left_testis_length", null, 4],
      ["left_testis_width", null, 2.7],
      ["left_testis_depth", null, 2.4],
      ["right_pampiniform_vein_diameter", null, 2],
      ["left_pampiniform_vein_diameter", null, 2.4],
    ],
    observations: [
      obs("USG_TESTIS_LENGTH", 4.2, "cm", "Testículo direito"),
      obs("USG_TESTIS_WIDTH", 2.8, "cm", "Testículo direito"),
      obs("USG_TESTIS_DEPTH", 2.5, "cm", "Testículo direito"),
      obs("USG_TESTIS_LENGTH", 4, "cm", "Testículo esquerdo"),
      obs("USG_TESTIS_WIDTH", 2.7, "cm", "Testículo esquerdo"),
      obs("USG_TESTIS_DEPTH", 2.4, "cm", "Testículo esquerdo"),
      obs("USG_PAMPINIFORM_VEIN_DIAMETER", 2, "mm", "Lado direito"),
      obs("USG_PAMPINIFORM_VEIN_DIAMETER", 2.4, "mm", "Lado esquerdo"),
    ],
    // 4.2 × 2.8 × 2.5 × 0.523 = 15.38; 4 × 2.7 × 2.4 × 0.523 = 13.56.
    formulas: { "right_testis_volume#null": 15.4, "left_testis_volume#null": 13.6 },
  },
  {
    definition: SOFT_TISSUE_V1,
    groupItems: { lesion: 1, lymph_node: 1 },
    values: [
      ["lesion_length", 1, 3],
      ["lesion_width", 1, 2],
      ["lesion_depth", 1, 1],
      ["lesion_skin_distance", 1, 0.5],
      // Regional lymph nodes, as in the cervical exam (review N33).
      ["lymph_node_long_axis", 1, 2.4],
      ["lymph_node_short_axis", 1, 0.8],
    ],
    observations: [
      obs("USG_SOFT_TISSUE_LESION_LENGTH", 3, "cm", "Lesão 1"),
      obs("USG_SOFT_TISSUE_LESION_WIDTH", 2, "cm", "Lesão 1"),
      obs("USG_SOFT_TISSUE_LESION_DEPTH", 1, "cm", "Lesão 1"),
      obs("USG_SOFT_TISSUE_LESION_SKIN_DISTANCE", 0.5, "cm", "Lesão 1"),
      obs("USG_LYMPH_NODE_LONG_AXIS", 2.4, "cm", "Linfonodo 1"),
      obs("USG_LYMPH_NODE_SHORT_AXIS", 0.8, "cm", "Linfonodo 1"),
    ],
    // 3 × 2 × 1 × 0.523 = 3.14; Solbiati index 2.4 / 0.8 = 3.
    formulas: { "lesion_volume#1": 3.1, "lymph_node_solbiati#1": 3 },
  },
  {
    definition: CERVICAL_V1,
    groupItems: { lymph_node: 2 },
    values: [
      ["lymph_node_long_axis", 1, 1.5],
      ["lymph_node_short_axis", 1, 0.5],
      ["lymph_node_long_axis", 2, 1.3],
      ["lymph_node_short_axis", 2, 0.9],
    ],
    observations: [
      obs("USG_LYMPH_NODE_LONG_AXIS", 1.5, "cm", "Linfonodo 1"),
      obs("USG_LYMPH_NODE_SHORT_AXIS", 0.5, "cm", "Linfonodo 1"),
      obs("USG_LYMPH_NODE_LONG_AXIS", 1.3, "cm", "Linfonodo 2"),
      obs("USG_LYMPH_NODE_SHORT_AXIS", 0.9, "cm", "Linfonodo 2"),
    ],
    // Solbiati index, long / short axis: 1.5 / 0.5 = 3; 1.3 / 0.9 = 1.444… → 1.4.
    formulas: { "lymph_node_solbiati#1": 3, "lymph_node_solbiati#2": 1.4 },
  },
];

function sorted(rows: readonly Projected[]): Projected[] {
  const key = (row: Projected) => `${row.qualifier ?? ""}|${row.code}`;
  return [...rows].sort((a, b) => key(a).localeCompare(key(b)));
}

describe("ultrasound catalogue: abdomen, urinary tract, pelvis and soft tissues (ticket 15)", () => {
  let databases: TestDatabases;
  let clinic: TestClinic;
  let graph: EncounterGraph;
  let doctor: AuthActor;
  let ultrasoundSpecialtyId: string;
  const patientBySex = new Map<string, string>();

  beforeAll(async () => {
    databases = openTestDatabases();
    clinic = await createTestClinic(databases);
    graph = await clinic.fixtures.encounterGraph();
    doctor = doctorActor(graph);
    ultrasoundSpecialtyId = generateUuidV7();
    await clinic.scope.run((tx) =>
      tx.insert(specialties).values({
        id: ultrasoundSpecialtyId,
        code: `USG_${randomBytes(4).toString("hex")}`,
        namePt: "Ultrassonografia",
        recordDomain: "MEDICAL",
        payloadSchemaKey: "ultrasound_v1",
      }),
    );
    for (const sex of ["FEMALE", "MALE"] as const) {
      const patientId = await clinic.fixtures.patient();
      await databases.owner
        .update(patients)
        .set({ biologicalSex: sex })
        .where(eq(patients.id, patientId));
      patientBySex.set(sex, patientId);
    }
  });

  afterAll(async () => {
    await databases.end();
  });

  it.each(
    CASES.map(
      (testCase) =>
        [`${testCase.definition.key} v${String(testCase.definition.version)}`, testCase] as const,
    ),
  )(
    "%s: is in the catalogue, signs a normal report and projects its measurements",
    async (_name, testCase) => {
      const { definition } = testCase;
      expect(ultrasoundExamDefinition(definition.key, definition.version)).toBe(definition);
      expect(definition.clinicalValidation).toBe("PENDING");

      const start = newUltrasoundReportValues(definition);
      const values = {
        ...start,
        clinicalIndication: "Avaliação de rotina.",
        groupItems: { ...start.groupItems, ...testCase.groupItems },
        measurements: testCase.values.map(([measurementId, item, value]) => ({
          measurementId,
          item,
          value,
        })),
      };
      const computed = Object.fromEntries(
        computeFormulas(definition, values).map((entry) => [
          `${entry.formula.id}#${String(entry.item)}`,
          entry.result.status === "OK" ? entry.result.value : entry.result.status,
        ]),
      );
      expect(computed).toEqual(testCase.formulas);

      const patientId =
        definition.applicableSex === null
          ? graph.patientId
          : patientBySex.get(definition.applicableSex);
      if (patientId === undefined) throw new Error("fixture");
      const encounterId = await clinic.fixtures.encounter({
        patientId,
        professionalId: graph.professionalId,
        specialtyId: ultrasoundSpecialtyId,
        roomId: graph.roomId,
      });
      const record = await createClinicalRecord(
        clinic.scope,
        doctor,
        {
          encounterId,
          specialtyPayload: { specialty: "ULTRASSONOGRAFIA", schemaVersion: 2, values },
        },
        CLIENT_META,
      );
      const signed = await signClinicalRecord(clinic.scope, doctor, record.id, CLIENT_META);
      expect(signed.status).toBe("SIGNED");

      const rows = await databases.owner
        .select({
          code: observations.code,
          value: observations.value,
          unit: observations.unit,
          qualifier: observations.qualifier,
        })
        .from(observations)
        .where(eq(observations.clinicalRecordId, record.id));
      expect(sorted(rows)).toEqual(sorted(testCase.observations));
    },
  );
});
