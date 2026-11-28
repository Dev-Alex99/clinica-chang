import { describe, expect, it } from "vitest";
import { ENCOUNTER_STATUSES } from "@/db/schema/enums";
import type { EncounterStatus } from "@/db/schema/enums";
import {
  assertValidEncounterTransition,
  canReassignEncounter,
  canTransitionEncounter,
  compareQueueEncounters,
  ENCOUNTER_PRIORITY_RANK,
  ENCOUNTER_TRANSITIONS,
  getAllowedEncounterTransitions,
  getEncounterPriorityRank,
  InvalidTransitionError,
  isTerminalEncounterStatus,
  sortEncounterQueue,
} from "./encounter-state-machine";

describe("encounter-state-machine", () => {
  describe("state transitions", () => {
    const validPairs: ReadonlyArray<readonly [EncounterStatus, EncounterStatus]> = [
      ["WAITING", "CALLED"],
      ["WAITING", "CANCELLED"],
      ["WAITING", "NO_SHOW"],
      ["CALLED", "IN_PROGRESS"],
      ["CALLED", "WAITING"],
      ["CALLED", "NO_SHOW"],
      ["CALLED", "CANCELLED"],
      ["IN_PROGRESS", "FINISHED"],
    ];

    const validSet = new Set(validPairs.map(([from, to]) => `${from}->${to}`));

    it("allows every valid transition defined by the clinic lifecycle", () => {
      for (const [from, to] of validPairs) {
        expect(canTransitionEncounter(from, to)).toBe(true);
        expect(() => assertValidEncounterTransition(from, to)).not.toThrow();
        expect(getAllowedEncounterTransitions(from)).toContain(to);
      }
    });

    it("rejects every invalid transition across all encounter status pairs with InvalidTransitionError (422)", () => {
      for (const from of ENCOUNTER_STATUSES) {
        for (const to of ENCOUNTER_STATUSES) {
          const key = `${from}->${to}`;
          if (validSet.has(key)) {
            continue;
          }

          expect(canTransitionEncounter(from, to)).toBe(false);

          let caught: unknown;
          try {
            assertValidEncounterTransition(from, to);
          } catch (error: unknown) {
            caught = error;
          }

          expect(caught).toBeInstanceOf(InvalidTransitionError);
          if (caught instanceof InvalidTransitionError) {
            expect(caught.statusCode).toBe(422);
            expect(caught.code).toBe("INVALID_TRANSITION");
            expect(caught.from).toBe(from);
            expect(caught.to).toBe(to);
            expect(caught.userMessagePtBr.length).toBeGreaterThan(0);
          }
        }
      }
    });

    it("marks FINISHED, CANCELLED, and NO_SHOW as terminal with no outgoing transitions", () => {
      const terminals: readonly EncounterStatus[] = ["FINISHED", "CANCELLED", "NO_SHOW"];
      for (const status of terminals) {
        expect(isTerminalEncounterStatus(status)).toBe(true);
        expect(ENCOUNTER_TRANSITIONS[status]).toHaveLength(0);
      }

      const nonTerminals: readonly EncounterStatus[] = ["WAITING", "CALLED", "IN_PROGRESS"];
      for (const status of nonTerminals) {
        expect(isTerminalEncounterStatus(status)).toBe(false);
        expect(ENCOUNTER_TRANSITIONS[status].length).toBeGreaterThan(0);
      }
    });

    it("allows reassignment only when WAITING or CALLED", () => {
      expect(canReassignEncounter("WAITING")).toBe(true);
      expect(canReassignEncounter("CALLED")).toBe(true);
      expect(canReassignEncounter("IN_PROGRESS")).toBe(false);
      expect(canReassignEncounter("FINISHED")).toBe(false);
      expect(canReassignEncounter("CANCELLED")).toBe(false);
      expect(canReassignEncounter("NO_SHOW")).toBe(false);
    });
  });

  describe("Brazilian legal priority & FIFO ordering", () => {
    it("ranks URGENT ahead of PRIORITY_LEGAL ahead of NORMAL", () => {
      expect(getEncounterPriorityRank("URGENT")).toBeLessThan(
        getEncounterPriorityRank("PRIORITY_LEGAL"),
      );
      expect(getEncounterPriorityRank("PRIORITY_LEGAL")).toBeLessThan(
        getEncounterPriorityRank("NORMAL"),
      );
      expect(ENCOUNTER_PRIORITY_RANK).toEqual({
        URGENT: 0,
        PRIORITY_LEGAL: 1,
        NORMAL: 2,
      });
    });

    it("sorts by priority level first and FIFO checkedInAt second without mutating input", () => {
      const input = [
        {
          id: "n-1",
          priorityLevel: "NORMAL" as const,
          checkedInAt: new Date("2026-11-28T11:00:00.000Z"),
        },
        {
          id: "p-2",
          priorityLevel: "PRIORITY_LEGAL" as const,
          checkedInAt: new Date("2026-11-28T11:15:00.000Z"),
        },
        {
          id: "u-2",
          priorityLevel: "URGENT" as const,
          checkedInAt: new Date("2026-11-28T11:20:00.000Z"),
        },
        {
          id: "p-1",
          priorityLevel: "PRIORITY_LEGAL" as const,
          checkedInAt: new Date("2026-11-28T11:05:00.000Z"),
        },
        {
          id: "n-2",
          priorityLevel: "NORMAL" as const,
          checkedInAt: new Date("2026-11-28T11:10:00.000Z"),
        },
        {
          id: "u-1",
          priorityLevel: "URGENT" as const,
          checkedInAt: new Date("2026-11-28T11:12:00.000Z"),
        },
      ];

      const originalOrder = input.map((item) => item.id);
      const sorted = sortEncounterQueue(input);

      expect(sorted.map((item) => item.id)).toEqual([
        "u-1",
        "u-2",
        "p-1",
        "p-2",
        "n-1",
        "n-2",
      ]);
      // Input array must remain untouched
      expect(input.map((item) => item.id)).toEqual(originalOrder);
    });

    it("supports ISO string timestamps and deterministic ID tie-breaking", () => {
      const sameTime = "2026-11-28T12:00:00.000Z";
      const a = { id: "enc-a", priorityLevel: "NORMAL" as const, checkedInAt: sameTime };
      const b = { id: "enc-b", priorityLevel: "NORMAL" as const, checkedInAt: sameTime };

      expect(compareQueueEncounters(a, b)).toBeLessThan(0);
      expect(compareQueueEncounters(b, a)).toBeGreaterThan(0);
      expect(compareQueueEncounters(a, a)).toBe(0);
    });
  });
});
