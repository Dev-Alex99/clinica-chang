import { describe, expect, it } from "vitest";
import { currentUltrasoundExamDefinitions, ultrasoundExamDefinition } from "../exam-catalog";
import type { UltrasoundExamDefinition } from "../exam-definition";
import {
  computeCalculators,
  computeFormulas,
  reportObservations,
  ultrasoundReportText,
} from "../report-evaluation";
import { newUltrasoundReportValues, ultrasoundReportValuesSchema } from "../report-payload";
import type { UltrasoundReportValues } from "../report-payload";

/**
 * Case tests of the obstetric exam definitions (ticket 17): known measurements through the
 * engine give the published Hadlock and Robinson values, and twins keep their values apart.
 */

function definition(key: string, version: number): UltrasoundExamDefinition {
  const found = ultrasoundExamDefinition(key, version);
  if (found === undefined) throw new Error(`Missing definition ${key} v${String(version)}`);
  return found;
}

type Entry = readonly [measurementId: string, item: number | null, value: number];

function report(
  exam: UltrasoundExamDefinition,
  entries: readonly Entry[],
  fetuses = 1,
): UltrasoundReportValues {
  return ultrasoundReportValuesSchema(exam).parse({
    ...newUltrasoundReportValues(exam),
    groupItems: { fetus: fetuses },
    measurements: entries.map(([measurementId, item, value]) => ({ measurementId, item, value })),
  });
}

function calculatorText(
  exam: UltrasoundExamDefinition,
  values: UltrasoundReportValues,
  calculatorId: string,
  item: number,
) {
  const computed = computeCalculators(exam, values).find(
    (entry) => entry.citation.calculatorId === calculatorId && entry.item === item,
  );
  return computed?.outcome.status === "OK" ? computed.outcome.textPt : computed?.outcome.status;
}

const biometry = (
  item: number,
  bpdMm: number,
  hcMm: number,
  acMm: number,
  flMm: number,
): Entry[] => [
  ["bpd", item, bpdMm],
  ["hc", item, hcMm],
  ["ac", item, acMm],
  ["fl", item, flMm],
];

/**
 * Rows of Hadlock et al., Radiology 1984;152:497–501, Table III (predicted measurements at a
 * menstrual age, cm), typed in mm. The combined GA (Table I) returns the row's age within a day;
 * the EFW (Hadlock IV, AJOG 1985) matches the 50th percentile of Hadlock's growth chart
 * (Radiology 1991;181:129–133, Table 2: 331 g, 1,559 g, 2,813 g) within 3.5%.
 */
const HADLOCK_TABLE_ROWS = [
  [20, [46, 177, 150, 33], "20 semanas e 0 dias", "342 g"],
  [30, [76, 284, 261, 58], "30 semanas e 1 dia", "1.563 g"],
  [36, [89, 328, 318, 70], "36 semanas e 0 dias", "2.813 g"],
] as const;

describe.each([
  ["obstetric", 2],
  ["obstetric_morphology", 1],
] as const)("%s v%i: fetal biometry by Hadlock", (key, version) => {
  it.each(HADLOCK_TABLE_ROWS)(
    "the %i-week row of Hadlock's table gives its GA and weight",
    (_weeks, [bpd, hc, ac, fl], age, weight) => {
      const exam = definition(key, version);
      const values = report(exam, biometry(1, bpd, hc, ac, fl));
      expect(calculatorText(exam, values, "hadlock_ga_combined", 1)).toBe(age);
      expect(calculatorText(exam, values, "hadlock_efw", 1)).toBe(weight);
    },
  );

  it("dates each parameter alone too (20-week row)", () => {
    const exam = definition(key, version);
    const values = report(exam, biometry(1, 46, 177, 150, 33));
    expect(
      ["hadlock_ga_bpd", "hadlock_ga_hc", "hadlock_ga_ac", "hadlock_ga_fl"].map((id) =>
        calculatorText(exam, values, id, 1),
      ),
    ).toEqual([
      "19 semanas e 6 dias",
      "20 semanas e 1 dia",
      "20 semanas e 2 dias",
      "20 semanas e 2 dias",
    ]);
  });

  it("is offered to female patients only", () => {
    expect(definition(key, version).applicableSex).toBe("FEMALE");
  });
});

describe.each([
  ["obstetric", 2],
  ["obstetric_first_trimester", 1],
  ["obstetric_morphology", 1],
] as const)("%s v%i: GA by the LMP beside GA by biometry", (key, version) => {
  const withDates = (dates: Record<string, string>, entries: readonly Entry[] = []) => {
    const exam = definition(key, version);
    return {
      exam,
      values: ultrasoundReportValuesSchema(exam).safeParse({ ...report(exam, entries), dates }),
    };
  };

  it("dates the pregnancy by the LMP (Naegele) at the exam date", () => {
    // 2026-07-01 → 2026-12-11 is 163 days = 23w2d; DPP = LMP + 280 days = 2027-04-07.
    const { exam, values } = withDates({ lmp: "2026-07-01", exam_date: "2026-12-11" });
    if (!values.success) throw values.error;
    const lmp = computeCalculators(exam, values.data).find(
      (entry) => entry.citation.calculatorId === "naegele_lmp",
    );
    expect(lmp?.outcome).toEqual({ status: "OK", textPt: "23 semanas e 2 dias; DPP 07/04/2027" });
    expect(ultrasoundReportText(exam, values.data).findings).toEqual(
      expect.arrayContaining([
        "Data da última menstruação (DUM): 01/07/2026",
        "Data do exame: 11/12/2026",
        "IG e DPP pela DUM (Naegele): 23 semanas e 2 dias; DPP 07/04/2027",
      ]),
    );
  });

  it("waits for both dates and refuses a date that does not exist", () => {
    const { exam, values } = withDates({ lmp: "2026-07-01" });
    if (!values.success) throw values.error;
    expect(
      computeCalculators(exam, values.data).find(
        (entry) => entry.citation.calculatorId === "naegele_lmp",
      )?.outcome.status,
    ).toBe("MISSING_INPUT");
    const invalid = withDates({ lmp: "2026-02-30" }).values;
    expect(invalid.success ? [] : invalid.error.issues.map((issue) => issue.message)).toEqual([
      "Data da última menstruação (DUM): data inválida.",
    ]);
    const unknown = withDates({ birthday: "2026-01-01" }).values;
    expect(unknown.success ? [] : unknown.error.issues.map((issue) => issue.message)).toEqual([
      "Data inexistente neste exame.",
    ]);
  });
});

describe("obstetric v2 (2nd/3rd trimester)", () => {
  it("adds the four quadrants into the amniotic fluid index", () => {
    const exam = definition("obstetric", 2);
    const values = report(exam, [
      ["afi_q1", null, 3.2],
      ["afi_q2", null, 4.1],
      ["afi_q3", null, 2.5],
      ["afi_q4", null, 3],
    ]);
    const afi = computeFormulas(exam, values).find((entry) => entry.formula.id === "afi");
    expect(afi?.result).toEqual({ status: "OK", value: 12.8 });
  });

  it("is the current obstetric exam a new report chooses", () => {
    expect(
      currentUltrasoundExamDefinitions().find((exam) => exam.key === "obstetric")?.version,
    ).toBe(2);
  });
});

describe("obstetric_first_trimester v1", () => {
  it.each([
    // Robinson & Fleming 1975 with the BMUS 2009 correction; NICE NG201: CRL 45–84 mm = 11+2 to 14+1.
    [45, "11 semanas e 2 dias"],
    [84, "14 semanas e 1 dia"],
    [12, "7 semanas e 3 dias"],
  ] as const)("CRL %d mm gives Robinson's GA %s", (crl, age) => {
    const exam = definition("obstetric_first_trimester", 1);
    const values = report(exam, [["crl", 1, crl]]);
    expect(calculatorText(exam, values, "robinson_crl", 1)).toBe(age);
  });

  it("records the nuchal translucency and the fetal heart rate", () => {
    const exam = definition("obstetric_first_trimester", 1);
    const values = report(exam, [
      ["crl", 1, 60],
      ["nt", 1, 1.8],
      ["fhr", 1, 158],
    ]);
    expect(reportObservations(exam, values)).toEqual([
      { code: "USG_FETAL_CRL", value: 60, qualifier: "Feto 1" },
      { code: "USG_FETAL_NT", value: 1.8, qualifier: "Feto 1" },
      { code: "USG_FETAL_HEART_RATE", value: 158, qualifier: "Feto 1" },
    ]);
    expect(exam.applicableSex).toBe("FEMALE");
  });
});

describe("twins: each fetus is measured, calculated and projected on its own", () => {
  it("first trimester: two CRLs, two Robinson ages", () => {
    const exam = definition("obstetric_first_trimester", 1);
    const values = report(
      exam,
      [
        ["crl", 1, 45],
        ["crl", 2, 84],
      ],
      2,
    );
    expect([1, 2].map((item) => calculatorText(exam, values, "robinson_crl", item))).toEqual([
      "11 semanas e 2 dias",
      "14 semanas e 1 dia",
    ]);
    expect(reportObservations(exam, values)).toEqual([
      { code: "USG_FETAL_CRL", value: 45, qualifier: "Feto 1" },
      { code: "USG_FETAL_CRL", value: 84, qualifier: "Feto 2" },
    ]);
  });

  it("2nd/3rd trimester: two biometries, two weights, two projections", () => {
    const exam = definition("obstetric", 2);
    const values = report(
      exam,
      [...biometry(1, 76, 284, 261, 58), ...biometry(2, 89, 328, 318, 70), ["fhr", 2, 140]],
      2,
    );

    expect([1, 2].map((item) => calculatorText(exam, values, "hadlock_efw", item))).toEqual([
      "1.563 g",
      "2.813 g",
    ]);
    expect(reportObservations(exam, values)).toEqual(
      expect.arrayContaining([
        { code: "USG_FETAL_BPD", value: 76, qualifier: "Feto 1" },
        { code: "USG_FETAL_BPD", value: 89, qualifier: "Feto 2" },
        { code: "USG_FETAL_FL", value: 58, qualifier: "Feto 1" },
        { code: "USG_FETAL_FL", value: 70, qualifier: "Feto 2" },
        { code: "USG_FETAL_HEART_RATE", value: 140, qualifier: "Feto 2" },
      ]),
    );
    expect(ultrasoundReportText(exam, values).findings).toEqual(
      expect.arrayContaining([
        "Feto 1 — Peso fetal estimado (Hadlock IV: DBP, CC, CA, CF): 1.563 g",
        "Feto 2 — Peso fetal estimado (Hadlock IV: DBP, CC, CA, CF): 2.813 g",
        "Feto 2 — Frequência cardíaca fetal (BCF): 140 /min",
      ]),
    );
  });
});

describe("obstetric_morphology v1", () => {
  it("starts with a normal phrase for each anatomical system of the checklist", () => {
    const exam = definition("obstetric_morphology", 1);
    expect(exam.regions.map((region) => region.labelPt)).toEqual(
      expect.arrayContaining([
        "Crânio e sistema nervoso central",
        "Face",
        "Coluna vertebral",
        "Coração",
        "Membros",
      ]),
    );
    const values = newUltrasoundReportValues(exam);
    for (const region of exam.regions) {
      expect(values.findingsByRegion[region.id]).toBe(region.normalPhrasePt);
    }
  });
});
