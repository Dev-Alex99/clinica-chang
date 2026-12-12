import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  APPOINTMENT_STATUSES,
  CLINICAL_RECORD_STATUSES,
  ENCOUNTER_STATUSES,
  PAYMENT_STATUSES,
} from "@/db/schema/enums";
import { DocumentIcon } from "./icons";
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

  it('says "Estornado" for a refunded payment: a refund is not a cancellation', () => {
    render(<StatusBadge kind="payment" status="CANCELLED" />);

    expect(screen.getByText("Estornado")).toBeTruthy();
    expect(screen.queryByText("Cancelado")).toBeNull();
  });
});

describe("StatusBadge neutral", () => {
  it("shows a fact that is not a workflow status in the cancelled status's neutral pill", () => {
    render(
      <>
        <StatusBadge kind="neutral" label="Formulário: Pediatria" icon={<DocumentIcon />} />
        <StatusBadge kind="encounter" status="CANCELLED" />
      </>,
    );

    const pill = screen.getByText("Formulário: Pediatria");
    const cancelled = screen.getByText("Cancelado");
    expect(pill.className).toBe(cancelled.className);
    expect(pill.querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(pill.hasAttribute("data-status")).toBe(false);
  });
});

describe("StatusBadge count", () => {
  it("is read as a number in parentheses after the name it counts", () => {
    render(
      <button type="button">
        Exames <StatusBadge kind="count" count={3} />
      </button>,
    );

    expect(screen.getByRole("button", { name: "Exames (3)" })).toBeTruthy();
  });

  it("keeps a zero visible: an empty list is information too", () => {
    render(
      <button type="button">
        Histórico <StatusBadge kind="count" count={0} />
      </button>,
    );

    expect(screen.getByRole("button", { name: "Histórico (0)" }).textContent).toContain("0");
  });
});
