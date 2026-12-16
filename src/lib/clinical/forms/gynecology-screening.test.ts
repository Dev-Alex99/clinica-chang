import { describe, expect, it } from "vitest";
import type { FormPatientContext, FormValues } from "./form-definition";
import { overdueScreenings } from "./gynecology-screening";

const TODAY = "2026-12-11";

/** A patient born on `birthDate`, seen on {@link TODAY}. */
function patientBorn(
  birthDate: string,
  sex: FormPatientContext["sex"] = "FEMALE",
): FormPatientContext {
  return { ageDays: Math.round((Date.parse(TODAY) - Date.parse(birthDate)) / 86_400_000), sex };
}

describe("overdueScreenings (spec 04, ticket 10; pending clinical validation, Dra. Adalfa)", () => {
  it.each<[string, FormPatientContext, FormValues, readonly string[]]>([
    ["24 years old: no screening yet", patientBorn("2002-06-01"), {}, []],
    ["turns 25 today with no preventivo: due", patientBorn("2001-12-11"), {}, ["CERVICAL:NEVER"]],
    ["one day before 25: not due", patientBorn("2001-12-12"), {}, []],
    [
      "30 years old, preventivo 2 years ago: up to date",
      patientBorn("1996-01-01"),
      { lastCervicalScreeningDate: "2024-12-12" },
      [],
    ],
    [
      "30 years old, preventivo exactly 3 years ago: due",
      patientBorn("1996-01-01"),
      { lastCervicalScreeningDate: "2023-12-11" },
      ["CERVICAL:OVERDUE"],
    ],
    [
      "30 years old, preventivo 3 years minus a day ago: up to date",
      patientBorn("1996-01-01"),
      { lastCervicalScreeningDate: "2023-12-12" },
      [],
    ],
    [
      "49 years old: preventivo only, no mammography",
      patientBorn("1977-06-01"),
      { lastCervicalScreeningDate: "2025-01-01" },
      [],
    ],
    [
      "50 years old, nothing recorded: both due",
      patientBorn("1976-06-01"),
      {},
      ["CERVICAL:NEVER", "MAMMOGRAPHY:NEVER"],
    ],
    [
      "55 years old, mammography 2 years ago today: due",
      patientBorn("1971-03-01"),
      { lastCervicalScreeningDate: "2025-01-01", lastMammographyDate: "2024-12-11" },
      ["MAMMOGRAPHY:OVERDUE"],
    ],
    [
      "55 years old, mammography a year ago: up to date",
      patientBorn("1971-03-01"),
      { lastCervicalScreeningDate: "2025-01-01", lastMammographyDate: "2025-12-01" },
      [],
    ],
    [
      "65 years old: preventivo no longer, mammography still",
      patientBorn("1961-01-01"),
      { lastMammographyDate: "2023-01-01" },
      ["MAMMOGRAPHY:OVERDUE"],
    ],
    ["75 years old: no screening", patientBorn("1951-01-01"), {}, []],
    ["male patient: never", patientBorn("1976-06-01", "MALE"), {}, []],
    [
      "intersex patient: as the table",
      patientBorn("1976-06-01", "INTERSEX"),
      {},
      ["CERVICAL:NEVER", "MAMMOGRAPHY:NEVER"],
    ],
  ])("%s", (_case, patient, values, expected) => {
    expect(
      overdueScreenings(values, patient, TODAY).map(
        (reminder) => `${reminder.screening}:${reminder.reason}`,
      ),
    ).toEqual(expected);
  });

  it("says when the last exam was and when it was due, in pt-BR", () => {
    expect(
      overdueScreenings(
        { lastCervicalScreeningDate: "2020-05-04" },
        patientBorn("1990-01-01"),
        TODAY,
      ),
    ).toEqual([
      {
        screening: "CERVICAL",
        reason: "OVERDUE",
        messagePt:
          "Preventivo vencido: último em 04/05/2020, recomendado a cada 3 anos, após os dois primeiros com intervalo de 1 ano e normais (25 a 64 anos).",
      },
    ]);
    expect(overdueScreenings({}, patientBorn("1970-01-01"), TODAY)[1]).toEqual({
      screening: "MAMMOGRAPHY",
      reason: "NEVER",
      messagePt: "Mamografia sem registro: recomendada a cada 2 anos (50 a 74 anos).",
    });
  });

  // Audit 2026-12-16: an altered last result leaves routine screening. INCA, "Diretrizes
  // Brasileiras para o Rastreamento do Câncer do Colo do Útero" (2016, and Portaria Conjunta
  // SAES/SECTICS nº 13/2025, https://www.cofen.gov.br/wp-content/uploads/2025/08/Rastreamento-Cancer-do-Colo-do-Utero.pdf)
  // give each abnormal cytology its own management; ACR BI-RADS (v2025) gives categories 0 and 3–6
  // additional imaging, short-interval follow-up, biopsy or treatment instead of routine screening.
  it("flags an altered last result whatever the interval and age band", () => {
    expect(
      overdueScreenings(
        { lastCervicalScreeningDate: "2026-06-01", lastCervicalScreeningResult: "ASC_US" },
        patientBorn("1990-01-01"),
        TODAY,
      ),
    ).toEqual([
      {
        screening: "CERVICAL",
        reason: "ABNORMAL",
        messagePt:
          "Preventivo: último resultado alterado (ASC-US) em 01/06/2026. O intervalo de rastreamento de rotina não se aplica: seguir a conduta específica para o resultado.",
      },
    ]);
    expect(
      overdueScreenings(
        { lastMammographyDate: "2026-06-01", lastMammographyBirads: "BIRADS_4" },
        patientBorn("1980-01-01"),
        TODAY,
      ).map((reminder) => `${reminder.screening}:${reminder.reason}`),
    ).toEqual(["CERVICAL:NEVER", "MAMMOGRAPHY:ABNORMAL"]);
  });

  it.each([
    ["NILM", "BIRADS_1"],
    ["NILM", "BIRADS_2"],
  ])("keeps routine screening after %s and %s", (cytology, birads) => {
    expect(
      overdueScreenings(
        {
          lastCervicalScreeningDate: "2026-06-01",
          lastCervicalScreeningResult: cytology,
          lastMammographyDate: "2026-06-01",
          lastMammographyBirads: birads,
        },
        patientBorn("1970-01-01"),
        TODAY,
      ),
    ).toEqual([]);
  });
});
