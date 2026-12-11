import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  APPOINTMENT_STATUSES,
  CLINICAL_RECORD_STATUSES,
  ENCOUNTER_STATUSES,
  PAYMENT_STATUSES,
} from "@/db/schema/enums";
import { StatusBadge, statusLabel } from "./status-badge";

/** Every status the database can hold, per kind: a new enum value without a label fails here. */
const ALL_STATUSES = [
  ...ENCOUNTER_STATUSES.map((status) => ({ kind: "encounter" as const, status })),
  ...APPOINTMENT_STATUSES.map((status) => ({ kind: "appointment" as const, status })),
  ...CLINICAL_RECORD_STATUSES.map((status) => ({ kind: "record" as const, status })),
  ...PAYMENT_STATUSES.map((status) => ({ kind: "payment" as const, status })),
];

describe("StatusBadge", () => {
  it.each(ALL_STATUSES)("labels $kind $status in pt-BR with an icon", (entry) => {
    const { container } = render(<StatusBadge {...entry} />);

    const label = statusLabel(entry);
    expect(label).toMatch(/^\p{Lu}[\p{Ll} -]*$/u);
    expect(screen.getByText(label)).toBeTruthy();
    expect(container.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
  });

  it('calls a waiting encounter "Aguardando", everywhere', () => {
    render(<StatusBadge kind="encounter" status="WAITING" />);

    expect(screen.getByText("Aguardando")).toBeTruthy();
  });

  it('no longer says "Na fila" for a checked-in appointment', () => {
    expect(statusLabel({ kind: "appointment", status: "CHECKED_IN" })).not.toMatch(/fila/i);
  });

  it("never paints a status in the danger red reserved for clinical alerts", () => {
    const { container } = render(
      <>
        {ALL_STATUSES.map((entry) => (
          <StatusBadge key={`${entry.kind}-${entry.status}`} {...entry} />
        ))}
      </>,
    );

    expect(container.innerHTML).not.toContain("danger");
  });
});
