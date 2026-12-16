import { describe, expect, it } from "vitest";
import { immunotherapyCourseWarningsPt } from "./immunotherapy-dose-warnings";
import type { ImmunotherapyCourseView, ImmunotherapyDoseView } from "./immunotherapy-schemas";

/**
 * Clinical audit 2026-12-16 (A11, A12): the next dose is still the last one plus the interval, but
 * the course now warns before it when the last dose caused a systemic reaction or the dose is
 * late. Source:
 * AAAAI/ACAAI, "Allergen Immunotherapy Practice Parameter Update" (2026), Tables 10 and 12
 * (https://college.acaai.org/wp-content/uploads/2026/08/2026-Allergen-Immunotherapy-Practice-Parameter-Update.pdf):
 * doses are modified after a systemic reaction and after a longer interval than scheduled.
 */

const DOSE: ImmunotherapyDoseView = {
  id: "0193b7a0-0000-7000-8000-000000000010",
  courseId: "0193b7a0-0000-7000-8000-000000000001",
  encounterId: "0193b7a0-0000-7000-8000-000000000003",
  doseNumber: 1,
  administeredAt: "2026-12-04T13:00:00.000Z",
  doseMl: 0.1,
  arm: "LEFT",
  lotNumber: "L-1",
  concentration: "1:1000",
  phase: "INDUCTION",
  administeredByName: "Médica",
  observationEndsAt: "2026-12-04T13:30:00.000Z",
  reaction: { grade: "NONE", detail: null, recordedAt: "2026-12-04T13:30:00.000Z" },
  lateReaction: null,
};

const COURSE: ImmunotherapyCourseView = {
  id: "0193b7a0-0000-7000-8000-000000000001",
  patientId: "0193b7a0-0000-7000-8000-000000000002",
  allergens: "Ácaros",
  manufacturer: "IPI ASAC",
  lotNumber: "L-1",
  concentration: "1:1000",
  phase: "INDUCTION",
  scheduleDescription: null,
  intervalDays: 7,
  status: "ACTIVE",
  createdAt: "2026-12-01T12:00:00.000Z",
  updatedAt: "2026-12-01T12:00:00.000Z",
  nextDoseDate: "2026-12-11",
  doses: [DOSE],
};

const ON_TIME = new Date("2026-12-11T13:00:00.000Z");
const SYSTEMIC: ImmunotherapyDoseView["reaction"] = {
  grade: "SYSTEMIC",
  detail: "Urticária",
  recordedAt: DOSE.observationEndsAt,
};

describe("immunotherapyCourseWarningsPt", () => {
  it("warns nothing for a dose on time after a dose without systemic reaction", () => {
    expect(immunotherapyCourseWarningsPt(COURSE, ON_TIME)).toEqual([]);
  });

  it("warns to reassess the dose after a systemic reaction at the end of the observation", () => {
    const course: ImmunotherapyCourseView = { ...COURSE, doses: [{ ...DOSE, reaction: SYSTEMIC }] };
    expect(immunotherapyCourseWarningsPt(course, ON_TIME)).toEqual([
      "A última aplicação teve reação sistêmica: reavalie o tratamento e ajuste (reduza) a dose antes da próxima aplicação.",
    ]);
  });

  it("warns the same after a late systemic reaction", () => {
    const course: ImmunotherapyCourseView = {
      ...COURSE,
      doses: [{ ...DOSE, lateReaction: SYSTEMIC }],
    };
    expect(immunotherapyCourseWarningsPt(course, ON_TIME)).toHaveLength(1);
  });

  it("only looks at the last dose", () => {
    const course: ImmunotherapyCourseView = {
      ...COURSE,
      doses: [
        { ...DOSE, reaction: SYSTEMIC },
        { ...DOSE, doseNumber: 2 },
      ],
    };
    expect(immunotherapyCourseWarningsPt(course, ON_TIME)).toEqual([]);
  });

  it("warns a late dose may need a reduced dose", () => {
    expect(immunotherapyCourseWarningsPt(COURSE, new Date("2026-12-12T13:00:00.000Z"))).toEqual([
      "Aplicação atrasada (prevista para 11/12/2026): um intervalo maior que o previsto pode exigir redução da dose, conforme o protocolo do fabricante.",
    ]);
  });

  it("warns no delay for a course that is not active", () => {
    const course: ImmunotherapyCourseView = { ...COURSE, status: "PAUSED", nextDoseDate: null };
    expect(immunotherapyCourseWarningsPt(course, new Date("2027-02-01T13:00:00.000Z"))).toEqual([]);
  });
});
