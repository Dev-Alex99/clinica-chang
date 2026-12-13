import { describe, expect, it } from "vitest";
import { groupConsecutiveAuditEvents, type GroupableAuditEvent } from "./audit-event-groups";

let sequence = 0;

function event(overrides: Partial<GroupableAuditEvent>): GroupableAuditEvent {
  sequence += 1;
  return {
    id: `event-${String(sequence)}`,
    actorId: "user-ana",
    action: "CLINICAL_RECORD_VIEWED",
    resourceType: "clinical_record",
    resourceId: "record-1",
    patientId: "patient-1",
    createdAt: "2026-12-10T12:00:00.000Z",
    ...overrides,
  };
}

describe("groupConsecutiveAuditEvents", () => {
  it("joins consecutive events of the same person, action and resource into one row", () => {
    const events = [
      event({ createdAt: "2026-12-10T12:40:00.000Z" }),
      event({ createdAt: "2026-12-10T12:30:00.000Z" }),
      event({ createdAt: "2026-12-10T12:12:00.000Z" }),
      event({ action: "CLINICAL_RECORD_SIGNED", createdAt: "2026-12-10T12:05:00.000Z" }),
    ];

    const groups = groupConsecutiveAuditEvents(events);

    expect(groups.map((group) => group.events.length)).toEqual([3, 1]);
    expect(groups[0]?.newest.createdAt).toBe("2026-12-10T12:40:00.000Z");
    expect(groups[0]?.oldest.createdAt).toBe("2026-12-10T12:12:00.000Z");
  });

  it("starts a new row when the person, the resource or the patient changes, or another event cuts in", () => {
    const events = [
      event({}),
      event({ actorId: "user-bia" }),
      event({ actorId: "user-bia", resourceId: "record-2" }),
      event({ actorId: "user-bia", resourceId: "record-2", patientId: "patient-2" }),
      event({ action: "PATIENTS_LISTED" }),
      event({}),
    ];

    expect(groupConsecutiveAuditEvents(events).map((group) => group.events.length)).toEqual([
      1, 1, 1, 1, 1, 1,
    ]);
  });

  it("reads a legacy action code as the action that replaced it", () => {
    const events = [
      event({ action: "OBSERVATIONS_VIEWED", resourceType: "observation" }),
      event({ action: "VITAL_SIGNS_VIEWED", resourceType: "observation" }),
    ];

    expect(groupConsecutiveAuditEvents(events)).toHaveLength(1);
  });

  it("never hides an event: the rows hold every event once, in the order received", () => {
    const actions = ["PATIENTS_LISTED", "PATIENT_VIEWED", "LOGIN_SUCCESS"] as const;
    const events = Array.from({ length: 200 }, (_, index) =>
      event({
        // Runs of five of each action, cut now and then by another person.
        action: actions[Math.floor(index / 5) % 3] ?? "PATIENTS_LISTED",
        actorId: index % 11 === 0 ? "user-bia" : "user-ana",
        resourceId: null,
      }),
    );

    const groups = groupConsecutiveAuditEvents(events);

    expect(groups.length).toBeLessThan(events.length);
    expect(groups.flatMap((group) => group.events.map((item) => item.id))).toEqual(
      events.map((item) => item.id),
    );
  });
});
