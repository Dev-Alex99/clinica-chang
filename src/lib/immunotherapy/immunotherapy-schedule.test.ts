import { describe, expect, it } from "vitest";
import {
  followUpDaysUntil,
  nextImmunotherapyDoseDate,
  observationEndsAt,
} from "./immunotherapy-schedule";

/**
 * The next application date of a course (spec 04, D7). Pending clinical validation (Dra. Adalfa):
 * the interval is the course's own, counted in clinic days (America/Bahia) from the last dose.
 */
describe("nextImmunotherapyDoseDate", () => {
  it.each([
    {
      scenario: "weekly induction",
      status: "ACTIVE",
      intervalDays: 7,
      lastDoseAt: "2026-12-11T13:00:00.000Z",
      expected: "2026-12-18",
    },
    {
      scenario: "monthly maintenance across a short month",
      status: "ACTIVE",
      intervalDays: 30,
      lastDoseAt: "2026-01-31T14:00:00.000Z",
      expected: "2026-03-02",
    },
    {
      scenario: "a late-evening dose counts on its Bahia day",
      status: "ACTIVE",
      intervalDays: 7,
      lastDoseAt: "2026-12-11T02:30:00.000Z",
      expected: "2026-12-17",
    },
    {
      scenario: "across the new year",
      status: "ACTIVE",
      intervalDays: 7,
      lastDoseAt: "2026-12-28T12:00:00.000Z",
      expected: "2027-01-04",
    },
    {
      scenario: "fortnightly induction",
      status: "ACTIVE",
      intervalDays: 14,
      lastDoseAt: "2026-02-20T12:00:00.000Z",
      expected: "2026-03-06",
    },
    {
      scenario: "a paused course has no next date",
      status: "PAUSED",
      intervalDays: 7,
      lastDoseAt: "2026-12-11T13:00:00.000Z",
      expected: null,
    },
    {
      scenario: "a completed course has no next date",
      status: "COMPLETED",
      intervalDays: 7,
      lastDoseAt: "2026-12-11T13:00:00.000Z",
      expected: null,
    },
    {
      scenario: "a stopped course has no next date",
      status: "STOPPED",
      intervalDays: 7,
      lastDoseAt: "2026-12-11T13:00:00.000Z",
      expected: null,
    },
    {
      scenario: "a course without doses has no next date",
      status: "ACTIVE",
      intervalDays: 7,
      lastDoseAt: null,
      expected: null,
    },
  ] as const)("$scenario", ({ status, intervalDays, lastDoseAt, expected }) => {
    expect(
      nextImmunotherapyDoseDate({
        status,
        intervalDays,
        lastDoseAt: lastDoseAt === null ? null : new Date(lastDoseAt),
      }),
    ).toBe(expected);
  });
});

describe("followUpDaysUntil", () => {
  it.each([
    { nextDate: "2026-12-18", now: "2026-12-11T13:00:00.000Z", expected: 7 },
    { nextDate: "2026-12-17", now: "2026-12-11T02:30:00.000Z", expected: 7 },
    { nextDate: "2026-12-11", now: "2026-12-11T13:00:00.000Z", expected: 1 },
    { nextDate: "2026-12-01", now: "2026-12-11T13:00:00.000Z", expected: 1 },
  ])("$nextDate from $now is $expected days", ({ nextDate, now, expected }) => {
    expect(followUpDaysUntil(nextDate, new Date(now))).toBe(expected);
  });
});

describe("observationEndsAt", () => {
  it("is 30 minutes after the application", () => {
    expect(observationEndsAt(new Date("2026-12-11T13:50:00.000Z")).toISOString()).toBe(
      "2026-12-11T14:20:00.000Z",
    );
  });
});
